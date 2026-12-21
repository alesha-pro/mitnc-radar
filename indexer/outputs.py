import json
import re
from collections import Counter
from datetime import datetime

from manifests import APACHE_NC, MITNC
from transport import ROOT

TRANSLATE = str.maketrans({"\u2014": "-", "\xab": '"', "\xbb": '"'})
ECOSYSTEMS = ("npm", "pypi", "cargo", "go", "huggingface", "other")


def clean(value):
    if isinstance(value, str):
        return value.translate(TRANSLATE)
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    return value


def summarize(repos, packages, audit, estimate):
    counts = Counter(p["ecosystem"] for p in packages)
    return dict(
        total_repos_indexed=len(repos),
        total_repos_github_estimate=estimate,
        total_stars=sum(r["stars"] for r in repos),
        unique_owners=len({r["full_name"].split("/")[0].lower() for r in repos}),
        published_packages_count=len(packages),
        license_drift_count=sum(r["license_drift"] for r in repos),
        ecosystems={k: counts[k] for k in ECOSYSTEMS},
        total_monthly_downloads_estimate=sum(p["downloads_last_month"] or 0 for p in packages),
        transitive_dependents_count=sum(p["transitive_dependents"] or 0 for p in packages),
        anthropics_org_repos_scanned=len(audit["manifest_summary"]),
        anthropics_org_direct_hits=len(audit["direct_matches"]),
        anthropics_org_transitive_hits=len(audit["transitive_matches"]),
    )


def graph(snapshot, evidence):
    nodes = {}
    edges = {}
    # Include the leading source for each family even without a registry release.
    leaders = {}
    for r in snapshot["repos"]:
        leaders.setdefault(r["license_id"], r)
    for r in snapshot["repos"][:25] + list(leaders.values()):
        name = r["full_name"]
        id = "github:" + name
        nodes[id] = dict(
            id=id,
            label=name,
            type="mitnc_package",
            ecosystem="github",
            stars=r["stars"],
            downloads=None,
            license_drift=r["license_drift"],
            repo=name,
            url=r["url"],
        )
    for p in snapshot["packages"]:
        eco = p["ecosystem"]
        target = eco + ":" + p["name"]
        nodes[target] = dict(
            id=target,
            label=p["name"],
            type="mitnc_package",
            ecosystem=eco,
            stars=p["stars"],
            downloads=p["downloads_last_month"],
            license_drift=p["license_drift"],
            repo=p["repo"],
            url="https://github.com/" + p["repo"],
        )
        for name, _, relation, _ in evidence[target]["samples"]:
            source = eco + ":" + name
            if source == target:
                continue
            nodes.setdefault(
                source,
                dict(
                    id=source,
                    label=name,
                    type="dependent",
                    ecosystem=eco,
                    stars=0,
                    downloads=None,
                    license_drift=False,
                    repo="",
                    url="",
                ),
            )
            if (source, target) not in edges or relation == "direct":
                edges[source, target] = dict(
                    source=source,
                    target=target,
                    relation="depends_on" if relation == "direct" else "transitively_depends_on",
                )
    return dict(
        generated_at=snapshot["generated_at"],
        nodes=list(nodes.values()),
        edges=list(edges.values()),
    )


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_shape(item, example, path=""):
    if item is None and path.split(".")[-1] in {
        "downloads_last_month",
        "direct_dependents",
        "transitive_dependents",
        "declared_license",
        "github_detected_license",
        "downloads",
        "language",
    }:
        return
    require(type(item) is type(example), "Wrong type at " + path)
    if isinstance(example, dict):
        require(
            set(item) == set(example),
            "Unexpected fields at " + path + ": " + str(set(item) ^ set(example)),
        )
        for k in example:
            check_shape(item[k], example[k], path + "." + k)
    if isinstance(example, list) and example:
        for entry in item:
            check_shape(entry, example[0], path + "[]")


def validate(s, g):
    # Version 1.0 had no license_id and only accepted verified MITNC records.
    s = {
        **s,
        "repos": [{"license_id": MITNC, **r} if r.get("mitnc_verified") else r for r in s["repos"]],
    }
    examples = re.findall(r"```json\s*(.*?)```", (ROOT.parent / "SCHEMA.md").read_text(), re.S)
    for obj, example in zip((s, g), examples[:2], strict=True):
        check_shape(obj, json.loads(example))
        require(obj == clean(obj), "Disallowed punctuation")
    require(
        datetime.fromisoformat(s["generated_at"]).tzinfo is not None
        and s["generated_at"] == g["generated_at"],
        "Mismatched collection time",
    )
    a = s["anthropics_audit"]
    repos = {r["full_name"]: r for r in s["repos"]}
    packages = {p["ecosystem"] + ":" + p["name"]: p for p in s["packages"]}
    require(repos and packages and a["repos_scanned"], "Empty collection")
    require(
        len(repos) == len(s["repos"]) and len(packages) == len(s["packages"]), "Duplicate records"
    )
    require(
        all(
            r["license_id"] in (MITNC, APACHE_NC)
            and r["mitnc_verified"] == (r["license_id"] == MITNC)
            and r["mitnc_version"] == ("MITNC-1.0" if r["license_id"] == MITNC else "Apache 2.0-NC")
            and r["mitnc_file"]
            and r["license_drift"] == bool(r["drift_reason"])
            for r in repos.values()
        ),
        "Invalid verification",
    )
    require(
        all(
            p["repo"] in repos
            and p["actual_license"] == repos[p["repo"]]["license_id"]
            and p["name"] in repos[p["repo"]]["packages"]
            and p["version"]
            and p["registry_url"]
            for p in packages.values()
        ),
        "Unlinked package",
    )
    require(
        a["repos_scanned"]
        == len(a["manifest_summary"])
        == len({r["repo"] for r in a["manifest_summary"]}),
        "Incomplete audit",
    )
    require(
        s["summary"]
        == summarize(s["repos"], s["packages"], a, s["summary"]["total_repos_github_estimate"]),
        "Inconsistent totals",
    )
    ids = {n["id"] for n in g["nodes"]}
    require(len(ids) == len(g["nodes"]) and set(packages) <= ids, "Invalid graph IDs")
    pairs = {(e["source"], e["target"]) for e in g["edges"]}
    require(len(pairs) == len(g["edges"]), "Duplicate edges")
    require(
        pairs
        == {
            (p["ecosystem"] + ":" + dep, k)
            for k, p in packages.items()
            for dep in p["sample_dependents"]
        }
        and all(src in ids and dst in ids and src != dst for src, dst in pairs),
        "Edge mismatch",
    )


def write(path, obj):
    data = json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    require(json.loads(data) == obj, "JSON round trip failed")
    tmp = ROOT / ".cache" / (path.name + ".tmp")
    tmp.write_text(data)
    tmp.replace(path)
