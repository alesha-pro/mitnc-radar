"""Collect, validate, then publish the two feeds. Requires Python 3.11+."""

import argparse
import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from audit import audit, collect_audit
from discover import collect, org, scan
from manifests import repository
from outputs import clean, graph, summarize, validate, write
from registries import packages
from transport import ROOT, Client


def evidence_for(row):
    return dict(
        commit=(row["defaultBranchRef"] or {}).get("target", {}).get("oid"),
        sha256={
            f: hashlib.sha256(body.encode()).hexdigest()
            for f, body in row["files"].items()
            if f.lower() != "readme.md"
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--resume",
        action="store_true",
        default=os.getenv("MITNC_RESUME") == "1",
        help="Continue the current live collection using this run's response cache",
    )
    args = parser.parse_args()
    c = Client(args.resume)
    with ThreadPoolExecutor(1) as pool:

        def org_scan():
            names = org(c)
            rows = scan(c, names, True)
            if not rows or len(rows) != len(names):
                raise RuntimeError("Incomplete public organization scan")
            return rows, collect_audit(c, rows)

        task = pool.submit(org_scan)
        names, estimates, code_counts, npm = collect(c)
        estimate, incomplete = estimates.get(
            '"MITNC-1.0" in:name,description,readme,topics', (0, True)
        )
        apache_search = code_counts.get('"LicenseRef-Apache-2.0-NC"')
        if incomplete or not estimate or not apache_search or apache_search[1]:
            raise RuntimeError("Incomplete GitHub search, preserving existing feeds")
        discovered = scan(c, names)
        repos = {r["full_name"]: r for row in discovered if (r := repository(row))}
        if not {"the-shop/mitnc", "try-works/apachenc"} <= repos.keys():
            raise RuntimeError("Missing a reference license, preserving existing feeds")
        rows = [row for row in discovered if row["nameWithOwner"] in repos]
        print("Verified", len(rows), "of", len(names), flush=True)
        pkgs, dependents, checked = packages(c, rows, repos, npm)
        org_rows, records = task.result()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    report, graphs = audit(records, repos, pkgs, now)
    ordered = sorted(repos.values(), key=lambda r: (-r["stars"], r["full_name"]))
    summary = summarize(ordered, pkgs, report, estimate)
    snapshot = clean(
        dict(
            generated_at=now, summary=summary, repos=ordered, packages=pkgs, anthropics_audit=report
        )
    )
    network = clean(graph(snapshot, dependents))
    validate(snapshot, network)
    evidence = clean(
        dict(
            generated_at=now,
            started_at=datetime.fromtimestamp(int(c.prefix) / 1e9, timezone.utc).isoformat(),
            repository_search=estimates,
            code_search=code_counts,
            unique_candidates=len(names),
            package_candidates=checked,
            sources={r["nameWithOwner"]: evidence_for(r) for r in rows + org_rows},
            dependents=dependents,
            anthropics=graphs,
        )
    )
    write(ROOT / "evidence.json", evidence)
    data = ROOT.parent / "data"
    data.mkdir(exist_ok=True)
    write(data / "supply-chain-graph.json", network)
    write(data / "snapshot.json", snapshot)
    print(
        summary,
        report["methodology_note"],
        len(network["nodes"]),
        "nodes",
        len(network["edges"]),
        "edges",
    )
    print("Responses", c.stats)


if __name__ == "__main__":
    main()
