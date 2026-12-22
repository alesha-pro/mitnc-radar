"""Compare named dependencies and explicit source references, without inferring use."""

from concurrent.futures import ThreadPoolExecutor

from manifests import key, manifests
from registries import NPM, SYSTEMS, base, esc, lookup, matches


def same_release(c, eco, name, version, repo):
    if eco == "npm":
        meta = (c.request(NPM + esc(name)) or {}).get("versions", {}).get(version, {})
        return matches(repo, meta.get("repository") or meta.get("homepage"))
    if eco == "pypi":
        meta = (c.request(f"https://pypi.org/pypi/{esc(name)}/{esc(version)}/json") or {}).get(
            "info"
        ) or {}
        return matches(repo, meta.get("project_urls") or meta.get("home_page"))
    if eco == "cargo":
        meta = c.request("https://crates.io/api/v1/crates/" + esc(name)) or {}
        return any(
            v["num"] == version and matches(repo, v.get("repository"))
            for v in meta.get("versions", [])
        )
    return eco == "go" and matches(repo, name)


def graph_for(c, task):
    eco, name, repo = task
    verified = lookup(c, eco, name, repo)
    if not verified:
        return None
    p, _ = verified
    version = p["version"]
    url = base(eco, name)

    def fetch(v):
        graph = c.request(f"{url}/versions/{esc(v)}:dependencies") or {}
        return graph.get("nodes") or []

    v = version
    nodes = fetch(v)
    if not nodes:
        releases = sorted(
            (c.request(url) or {}).get("versions", []),
            key=lambda i: i.get("publishedAt", ""),
            reverse=True,
        )
        others = [
            r["versionKey"]["version"]
            for r in releases
            if not r.get("isDeprecated")
            and r["versionKey"]["version"] != version
            and "-" not in r["versionKey"]["version"]
        ]
        for idx in (0, 1, 3, 7, 15, 31):
            if idx >= len(others):
                break
            v = others[idx]
            nodes = fetch(v)
            if nodes and same_release(c, eco, name, v, repo):
                break
            nodes = []
    direct, indirect = set(), set()
    for node in nodes:
        if node["relation"] not in ("DIRECT", "INDIRECT"):
            continue
        k = node["versionKey"]
        dest = direct if node["relation"] == "DIRECT" else indirect
        dest.add(key(k["system"].lower(), k["name"]))
    note = dict(
        package=eco + ":" + name,
        registry_version=version,
        graph_version=v if nodes else None,
        direct=len(direct),
        indirect=len(indirect),
        errors=sum(len(n.get("errors", [])) for n in nodes),
    )
    return repo, note, direct, indirect


def collect_audit(c, rows):
    records = {}
    tasks = set()
    for row in rows:
        repo = row["nameWithOwner"]
        direct, locked = set(), set()
        ms = manifests(row)
        for path, m in ms.items():
            direct.update(m.direct)
            locked.update(m.locked)
            if (
                m.name
                and m.ecosystem in SYSTEMS
                and path in ("package.json", "Cargo.toml", "pyproject.toml", "go.mod")
            ):
                tasks.add((m.ecosystem, key(m.ecosystem, m.name)[1], repo))
        if repo == "anthropics/claude-code":
            tasks.add(("npm", "@anthropic-ai/claude-code", repo))
        records[repo] = dict(files=sorted(ms), direct=direct, locked=locked, graphs=[])
    with ThreadPoolExecutor(6) as pool:
        for g in pool.map(lambda t: graph_for(c, t), sorted(tasks)):
            if g:
                repo, note, direct, indirect = g
                records[repo]["graphs"].append((note, direct, indirect))
                print("Published graph", repo, note, flush=True)
    return records


def audit(records, repos, packages, now):
    targets = {key(p["ecosystem"], p["name"]) for p in packages}
    targets.update(("github", s.lower()) for s in repos)
    direct_matches, transitive_matches, summary = [], [], []
    proofs = {}
    for repo, r in sorted(records.items()):
        direct = set(r["direct"])
        indirect = set(r["locked"])
        proofs[repo] = dict(root_direct=len(direct), lock_only=len(indirect - direct), graphs=[])
        for note, gd, gi in r["graphs"]:
            proofs[repo]["graphs"].append(note)
            direct.update(gd)
            indirect.update(gi)
        hits = []
        for values, dest in ((direct, direct_matches), (indirect - direct, transitive_matches)):
            for eco, name in sorted(values & targets):
                source = []
                if (eco, name) in r["direct"]:
                    source.append("manifest")
                if (eco, name) in r["locked"]:
                    source.append("lock/indirect")
                for note, gd, gi in r["graphs"]:
                    if (eco, name) in gd | gi:
                        source.append(note["package"] + "@" + note["graph_version"])
                hit = dict(repo=repo, ecosystem=eco, name=name, sources=source)
                hits.append(hit)
                dest.append(hit)
        summary.append(
            dict(
                repo=repo,
                manifests_checked=r["files"],
                dependencies_count=len(direct | indirect),
                mitnc_hits=hits,
            )
        )
    graphs = [
        (repo, n) for repo, r in records.items() for n, _, _ in r["graphs"] if n["graph_version"]
    ]
    docs = sum(len(s["manifests_checked"]) for s in summary)
    count = sum(s["dependencies_count"] for s in summary)
    note = (
        f"All public anthropics repositories including archives and forks. {docs} parsed root manifests and locks, "
        f"{count} distinct per-repo ecosystem/name or GitHub source keys across declarations, locks and release graphs. "
        "Includes dev and optional dependencies. Lock-only names and Go indirect entries are possible indirect matches. "
        "PyPI names normalized, GitHub paths case-insensitive. No nested workspaces or private code. "
        "An empty manifest list means no supported root manifest parsed. "
        f"deps.dev graphs ({len(graphs)}, registry-linked releases only, earlier release when latest unavailable): "
        + (", ".join(n["package"] + "@" + n["graph_version"] for _, n in graphs) or "none")
        + ". "
        "Name matches do not establish use of any licensed version or a violation. MITNC-1.0, Apache 2.0-NC and VNAC-1.2 "
        "describe current repository files. Published artifacts may differ. "
        "See MITNC Section 2(c), Apache 2.0-NC Section 10(c) and VNAC-1.2 Sections 3-5."
    )
    return dict(
        scanned_at=now,
        repos_scanned=len(summary),
        direct_matches=direct_matches,
        transitive_matches=transitive_matches,
        manifest_summary=summary,
        methodology_note=note,
    ), proofs
