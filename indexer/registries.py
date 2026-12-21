"""Only accept package identities tied back to the verified repository."""

import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

from discover import links
from manifests import drift, key, manifests

SYSTEMS = ("npm", "pypi", "cargo", "go")
DEPS = "https://api.deps.dev/v3alpha/systems"
NPM = "https://registry.npmjs.org/"
HF = "https://huggingface.co/"
HF_LINK = re.compile(r"https?://huggingface\.co/(datasets/)?([\w.-]+/[\w.-]+)")
CHROME = re.compile(
    r"https?://(?:chromewebstore\.google\.com/detail/|chrome\.google\.com/webstore/detail/)(?:[\w%-]+/)?([a-p]{32})"
)


def esc(name):
    return quote(name, safe="")


def registry_license(value):
    if isinstance(value, dict):
        value = value.get("type")
    if not value:
        return None
    text = str(value).strip()
    # PyPI can carry the full grant instead of an SPDX expression. Keep the
    # version rather than truncating to the ambiguous first line "Apache License".
    if re.match(r"Apache License\s+Version 2\.0, January 2004\b", text, re.IGNORECASE):
        return "Apache-2.0"
    return text.splitlines()[0].strip()[:180] if text else None


def matches(repo, metadata):
    return repo.lower() in {s.lower() for s in links(metadata)}


def candidates(c, rows, npm):
    names = {r["nameWithOwner"].lower(): r["nameWithOwner"] for r in rows}
    candidates = set()
    for row in rows:
        repo = row["nameWithOwner"]
        for m in manifests(row).values():
            if m.name and m.ecosystem in SYSTEMS:
                candidates.add((m.ecosystem, key(m.ecosystem, m.name)[1], repo))
            if m.vscode:
                candidates.add(("vscode", m.vscode, repo))
        for f, body in row["files"].items():
            if f.lower() != "readme.md":
                continue
            for kind, n in HF_LINK.findall(body):
                if n.split("/")[0] not in (
                    "docs",
                    "spaces",
                    "collections",
                    "blog",
                    "papers",
                    "organizations",
                    "api",
                ):
                    candidates.add(("huggingface", kind + n.rstrip("."), repo))
            if "manifest.json" in row["files"] or "package.json" in row["files"]:
                candidates.update(("chrome", n, repo) for n in CHROME.findall(body))
    for item in npm:
        p = item["package"]
        for name in links(p.get("links")):
            if name.lower() in names:
                candidates.add(("npm", p["name"], names[name.lower()]))
    for kind in ("models", "datasets"):
        for p in c.request(HF + "api/" + kind, params={"search": "mitnc"}) or []:
            name = p["id"]
            card = c.request(
                HF + ("datasets/" if kind == "datasets" else "") + name + "/raw/main/README.md",
                raw=True,
            )
            for slug in links(card):
                if slug.lower() in names:
                    candidates.add(
                        (
                            "huggingface",
                            ("datasets/" if kind == "datasets" else "") + name,
                            names[slug.lower()],
                        )
                    )
    return sorted(candidates, key=lambda t: (t[1], t[0], t[2]))


def extension(c, name, repo):
    url = "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery"
    payload = {"filters": [{"criteria": [{"filterType": 7, "value": name}]}], "flags": 147}
    gallery = c.request(url, payload=payload) or {}
    for result in gallery.get("results", []):
        for entry in result["extensions"]:
            full = entry["publisher"]["publisherName"] + "." + entry["extensionName"]
            if full.lower() != name.lower():
                continue
            for version in entry.get("versions", []):
                sources = [
                    p["value"]
                    for p in version.get("properties", [])
                    if p["key"].endswith((".Source", ".GitHub"))
                ]
                if matches(repo, sources):
                    return (
                        "https://marketplace.visualstudio.com/items?itemName=" + name,
                        version["version"],
                        None,
                    )
    url = "https://open-vsx.org/api/" + name.replace(".", "/", 1) + "/latest"
    meta = c.request(url) or {}
    if matches(repo, meta.get("repository")):
        return url, meta.get("version"), meta.get("license")
    return None


def lookup(c, eco, name, repo):
    # Paths on each registry are constructed from constrained identifiers.
    if not re.fullmatch(r"[\w.@+-]+(?:/[\w.@+-]+)*", name) or ".." in name:
        return None
    n = esc(name)
    monthly = license = None
    reverse = []
    if eco == "npm":
        if not re.fullmatch(r"(?:@[\w.-]+/)?[\w.-]+", name):
            return None
        url = NPM + n
        data = c.request(url) or {}
        version = data.get("dist-tags", {}).get("latest")
        p = data.get("versions", {}).get(version) or {}
        if (
            not p
            or p.get("name") != name
            or not matches(repo, p.get("repository") or data.get("repository") or p.get("homepage"))
        ):
            return None
        license = p.get("license")
        monthly = (c.request("https://api.npmjs.org/downloads/point/last-month/" + n) or {}).get(
            "downloads"
        )
    elif eco == "pypi":
        url = f"https://pypi.org/pypi/{n}/json"
        p = (c.request(url) or {}).get("info") or {}
        urls = p.get("project_urls") or {}
        sources = [
            v
            for k, v in urls.items()
            if k.lower() in ("source", "source code", "repository", "code", "github")
        ]
        if not p or not matches(repo, sources or [p.get("home_page"), urls]):
            return None
        version = p["version"]
        license = p.get("license_expression") or p.get("license")
        monthly = (
            (c.request(f"https://pypistats.org/api/packages/{n}/recent") or {}).get("data") or {}
        ).get("last_month")
    elif eco == "cargo":
        url = f"https://crates.io/api/v1/crates/{n}"
        data = c.request(url) or {}
        p = data.get("crate") or {}
        if not matches(repo, p.get("repository") or p.get("homepage")):
            return None
        version = p.get("max_stable_version") or p.get("max_version")
        license = next((v["license"] for v in data["versions"] if v["num"] == version), None)
        rev = c.request(url + "/reverse_dependencies", params={"per_page": 100}) or {}
        reverse = [(v["crate"], v["num"], "direct", "crates.io") for v in rev.get("versions", [])]
    elif eco == "go":
        if not name.startswith("github.com/"):
            return None
        escaped = re.sub("[A-Z]", lambda m: "!" + m[0].lower(), name)
        url = f"https://proxy.golang.org/{escaped}/@latest"
        p = c.request(url) or {}
        version = p.get("Version")
        if (
            not version
            or not matches(repo, name)
            or (p.get("Origin", {}).get("URL") and not matches(repo, p["Origin"]["URL"]))
        ):
            return None
        # @latest may synthesize a pseudo-version for any public git repo.
        if not re.fullmatch(r"v\d+\.\d+\.\d+(?:\+incompatible)?", version):
            return None
        mod = c.request(f"https://proxy.golang.org/{escaped}/@v/{version}.mod", raw=True)
        if not mod or not re.search(r'(?m)^module\s+"?' + re.escape(name) + r'"?\s*$', mod):
            return None
    elif eco == "huggingface":
        dataset = name.startswith("datasets/")
        url = HF + "api/" + (name if dataset else "models/" + name)
        p = c.request(url) or {}
        if not p.get("sha") or not matches(
            repo, c.request(HF + name + "/raw/main/README.md", raw=True)
        ):
            return None
        version = p["sha"]
        license = (p.get("cardData") or {}).get("license")
        monthly = p.get("downloads")
    elif eco == "vscode":
        result = extension(c, name, repo)
        if not result:
            return None
        url, version, license = result
        eco = "other"
    elif eco == "chrome":
        # Accept a signed update channel version only when linked by the project.
        url = "https://clients2.google.com/service/update2/crx"
        xml = c.request(
            url,
            params={
                "response": "updatecheck",
                "prodversion": "140.0.0.0",
                "acceptformat": "crx3",
                "x": "id=" + name + "&v=0.0.0.0&uc",
            },
            raw=True,
        )
        update = re.search(r"<updatecheck\b[^>]*\bversion=['\"]([\d.]+)", xml or "")
        if not update or name not in xml:
            return None
        version = update[1]
        url = "https://chromewebstore.google.com/detail/" + name
        eco = "other"
    else:
        return None
    if not version:
        return None
    return dict(
        ecosystem=eco,
        name=name,
        version=version,
        repo=repo,
        registry_url=url,
        declared_license=registry_license(license),
        downloads_last_month=monthly,
        direct_dependents=None,
        transitive_dependents=None,
        sample_dependents=[],
    ), reverse


def base(eco, name):
    return f"{DEPS}/{eco}/packages/{esc(name)}"


def dependents(c, p, reverse):
    eco, name, v = p["ecosystem"], p["name"], p["version"]
    if eco not in SYSTEMS:
        return {}
    endpoint = base(eco, name) + "/versions/" + esc(v) + ":dependents"
    counts = c.request(endpoint) or {}
    p["direct_dependents"] = counts.get("directDependentCount")
    p["transitive_dependents"] = counts.get("indirectDependentCount")
    # Public deps.dev site data gives names and versions absent from GetDependents.
    sample = c.request(f"https://deps.dev/_/s/{eco}/p/{esc(name)}/v/{esc(v)}/dependents") or {}
    if sample.get("version") == v and key(eco, sample["package"]["name"]) == key(eco, name):
        for kind in ("direct", "indirect"):
            for s in sample.get(kind + "Sample", []):
                reverse.append((s["package"]["name"], s["version"], kind, "deps.dev"))
    return counts


def packages(c, rows, repos, npm):
    tasks = candidates(c, rows, npm)
    print("Registry candidates", len(tasks), flush=True)

    def verify(task):
        out = lookup(c, *task)
        if not out:
            return None
        p, reverse = out
        p["actual_license"] = repos[p["repo"]]["license_id"]
        p["license_drift"] = p["ecosystem"] != "huggingface" and drift(
            p["declared_license"] or "", p["actual_license"]
        )
        counts = dependents(c, p, reverse)
        p["sample_dependents"] = sorted({t[0] for t in reverse if t[0] != p["name"]})
        p["stars"] = repos[p["repo"]]["stars"]
        return p, dict(counts=counts, samples=reverse)

    result = {}
    evidence = {}
    with ThreadPoolExecutor(8) as pool:
        for i, out in enumerate(pool.map(verify, tasks)):
            if i % 100 == 0:
                print("Checked", i, "registry candidates", len(result), "linked", flush=True)
            if out:
                p, ev = out
                id = p["ecosystem"] + ":" + p["name"]
                if id in result and p["repo"] != result[id]["repo"]:
                    raise ValueError("Ambiguous provenance: " + id)
                result[id] = p
                evidence[id] = ev
    for p in result.values():
        r = repos[p["repo"]]
        r["packages"].append(p["name"])
        r["ecosystems"] = sorted(set(r["ecosystems"]) | {p["ecosystem"]})
    return (
        sorted(result.values(), key=lambda p: -(p["downloads_last_month"] or 0)),
        evidence,
        len(tasks),
    )
