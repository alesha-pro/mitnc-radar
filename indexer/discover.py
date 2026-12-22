import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

from transport import GH, ROOT

SLUG = r"[\w.-]+/[\w.-]+"
REPO_LINK = re.compile(r"(?<![\w.-])github\.com[/:](" + SLUG + r")", re.I)
MANIFESTS = (
    "package.json",
    "pyproject.toml",
    "setup.cfg",
    "Cargo.toml",
    "go.mod",
    "composer.json",
    "manifest.json",
)
AUDIT = (
    *MANIFESTS,
    "requirements.txt",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "uv.lock",
    "Cargo.lock",
    "poetry.lock",
    "go.sum",
    "pnpm-lock.yaml",
    "yarn.lock",
)
LICENSE = re.compile(r"(?:LICEN[CS]E|COPYING)(?:\.(?:md|txt|rst))?$", re.I)


def links(text):
    return {m.rstrip(".").removesuffix(".git") for m in REPO_LINK.findall(str(text))}


def search(c, kind, terms, pages):
    found = {}
    counts = {}
    for phrase, limit in zip(terms, pages):
        for page in range(1, limit + 1):
            params = dict(q=phrase, per_page=100, page=page)
            if kind == "repositories":
                params.update(sort="stars", order="desc")
            d = c.gh("search/" + kind, **params)
            if not d or not d.get("items"):
                break
            if page == 1:
                counts[phrase] = [d["total_count"], d["incomplete_results"]]
                print(kind, phrase, counts[phrase], flush=True)
            for item in d["items"]:
                repo = item.get("repository", item)
                if not repo.get("private"):
                    found[repo["full_name"]] = repo.get("stargazers_count", 0)
            if len(d["items"]) < 100 or page * 100 >= d["total_count"]:
                break
    return found, counts


def collect(c):
    terms = [
        '"MITNC-1.0" filename:' + name
        for name in ("LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING")
    ]
    terms += [
        '"LicenseRef-Apache-2.0-NC"',
        '"Apache 2.0-NC License" filename:LICENSE',
        '"LicenseRef-MITNC-1.0"',
        '"NO CLAUDE EXCLUSION"',
        '"Anthropic, PBC" "MIT + NO CLAUDE"',
        '"VNAC-1.2"',
    ]
    with ThreadPoolExecutor(2) as pool:
        code = pool.submit(search, c, "code", terms, [10, 3, 2, 1, 3, 3, 1, 1, 1, 3])
        repos = pool.submit(
            search,
            c,
            "repositories",
            [
                t + " in:name,description,readme,topics"
                for t in (
                    "MITNC",
                    '"MITNC-1.0"',
                    '"no-claude"',
                    '"Apache 2.0-NC"',
                    "apachenc",
                    '"VNAC-1.2"',
                )
            ],
            [7, 3, 2, 3, 2, 2],
        )
        seeds = {}
        base = GH + "/repos/manuelpaulo/awesome-mitnc/contents/"
        data = json.loads(c.request(base + "data.json", raw=True) or "{}")
        for a in data.get("adopters", []):
            seeds[a["repo"]] = a.get("stars", 0)
        extras = links(c.request(base + "README.md", raw=True))
        for endpoint in ("issues", "issues/comments", "pulls"):
            for page in range(1, 4):
                args = {} if endpoint == "issues/comments" else {"state": "all"}
                items = (
                    c.gh("repos/the-shop/mitnc/" + endpoint, per_page=100, page=page, **args) or []
                )
                for item in items:
                    extras.update(links(item.get("body")))
                if len(items) < 100:
                    break
        discussions = c.graphql(
            '{repository(owner:"the-shop",name:"mitnc"){discussions(first:50){nodes{body comments(first:10){nodes{body}}}}}}'
        )
        extras.update(links(discussions))
        npm_items = []
        for term in ("MITNC", "apachenc", "VNAC-1.2"):
            npm = c.request(
                "https://registry.npmjs.org/-/v1/search", params={"text": term, "size": 250}
            )
            npm_items.extend((npm or {}).get("objects", []))
        for item in npm_items:
            extras.update(links(item["package"].get("links")))
        sr, rc = repos.result()
        sc, cc = code.result()
    slugs = [
        "the-shop/mitnc",
        "try-works/apachenc",
        "d2e2f2/vnac-license",
        "alesha-pro/llm.asm",
        "xvirobotics/metabot",
        *seeds,
        *sr,
        *sorted(extras),
        *sc,
    ]
    # Keep previously verified repositories in scope as capped search pages move.
    snapshot = ROOT.parent / "data" / "snapshot.json"
    if snapshot.exists():
        slugs.extend(r["full_name"] for r in json.loads(snapshot.read_text())["repos"])
    unique = {s.lower(): s for s in slugs if re.fullmatch(SLUG, s) and ".." not in s}
    print("Candidates", len(unique), "repo search", rc, "code search", cc, flush=True)
    return list(unique.values()), rc, cc, npm_items


def org(c):
    names = []
    for page in range(1, 100):
        items = c.gh(
            "orgs/anthropics/repos", type="public", per_page=100, page=page, sort="full_name"
        )
        if items is None:
            raise RuntimeError("Incomplete org listing")
        names.extend(item["full_name"] for item in items if not item["private"])
        if len(items) < 100:
            break
    return list(dict.fromkeys(names))


def chunks(items, n):
    for i in range(0, len(items), n):
        yield items[i : i + n]


def read_batch(c, slugs, audit, rest=None):
    fields = """nameWithOwner isPrivate description stargazerCount forkCount primaryLanguage{name}
    licenseInfo{spdxId} createdAt pushedAt defaultBranchRef{target{oid}}
    root:object(expression:"HEAD:"){... on Tree{entries{name type}}}"""
    if rest:
        fields = fields.split("root:")[0]
    q = " ".join(
        f"r{i}:repository(owner:{json.dumps(s.split('/')[0])},name:{json.dumps(s.split('/')[1])}){{{fields}}}"
        for i, s in enumerate(slugs)
    )
    data = c.graphql("{" + q + "}")
    if not data and len(slugs) > 1:
        return [
            row
            for b in chunks(slugs, (len(slugs) + 1) // 2)
            for row in read_batch(c, b, audit, rest)
        ]
    rows = []
    files = []
    for i, s in enumerate(slugs):
        r = data.get(f"r{i}")
        if not r or r["isPrivate"]:
            if audit:
                raise RuntimeError("Missing org metadata " + s)
            continue
        sha = ((r.get("defaultBranchRef") or {}).get("target") or {}).get("oid")
        tree = rest.tree(r["nameWithOwner"], sha) if rest and sha else r.pop("root", None) or {}
        if audit and r["defaultBranchRef"] and "entries" not in tree:
            raise RuntimeError("Cannot enumerate org tree " + s)
        names = [e["name"] for e in tree.get("entries", []) if e["type"] == "blob"]
        if audit:
            wanted = [f for f in AUDIT if f in names]
        else:
            wanted = sorted(f for f in names if LICENSE.fullmatch(f))
            if not wanted:
                continue
            wanted.extend(f for f in MANIFESTS if f in names)
            if (r.get("primaryLanguage") or {}).get("name") in ("Python", "Jupyter Notebook") or r[
                "stargazerCount"
            ] >= 100:
                wanted.extend(f for f in names if f.lower() == "readme.md")
        r["files"] = {}
        rows.append(r)
        for name in wanted:
            if rest:
                rest.read(r, name, sha, tree)
            else:
                files.append((r, name, sha))
    for batch in chunks(files, 12 if audit else 45):
        read_files(c, batch)
    if audit and any(name not in r["files"] for r, name, _ in files):
        raise RuntimeError("Incomplete organization root files")
    return rows


def read_files(c, batch):
    query = []
    for i, (r, name, sha) in enumerate(batch):
        owner, repo = r["nameWithOwner"].split("/")
        query.append(
            f'r{i}:repository(owner:"{owner}",name:"{repo}"){{file:object(expression:"{sha}:{name}"){{... on Blob{{text isTruncated}}}}}}'
        )
    data = c.graphql("{" + " ".join(query) + "}")
    if not data and len(batch) > 1:
        for b in chunks(batch, (len(batch) + 1) // 2):
            read_files(c, b)
        return
    for i, (r, name, sha) in enumerate(batch):
        file = (data.get(f"r{i}") or {}).get("file") or {}
        body = file.get("text")
        if body is None or file.get("isTruncated"):
            body = c.request(
                f"{GH}/repos/{r['nameWithOwner']}/contents/{quote(name)}",
                params={"ref": sha},
                raw=True,
            )
        if body is None:
            print("Missing blob", r["nameWithOwner"], name, flush=True)
        else:
            r["files"][name] = body


class RestFiles:
    """Read public trees and blobs by immutable ref when GraphQL only serves metadata."""

    def __init__(self, client):
        self.client = client
        self.trees = {}
        self.blobs = {}
        evidence = ROOT / "evidence.json"
        self.sources = json.loads(evidence.read_text())["sources"] if evidence.exists() else {}
        for path in client.cache.iterdir():
            if len(path.name) != 64:
                continue
            _, response = json.loads(path.read_bytes())
            if isinstance(response, str):
                # Raw REST text can already be cached for an identical blob
                # in another repository, including after an interrupted run.
                self.remember(response)
                continue
            if not isinstance(response, dict) or not isinstance(response.get("data"), dict):
                continue
            for row in response["data"].values():
                if not isinstance(row, dict):
                    continue
                if row.get("root") and row.get("defaultBranchRef"):
                    sha = row["defaultBranchRef"]["target"]["oid"]
                    self.trees[row["nameWithOwner"], sha] = row["root"]
                blob = row.get("file") or {}
                text = blob.get("text") if isinstance(blob, dict) else None
                if isinstance(text, str) and not blob.get("isTruncated"):
                    self.remember(text)

    def remember(self, text):
        raw = text.encode()
        self.blobs[hashlib.sha256(raw).hexdigest()] = text
        self.blobs[hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()] = text

    def tree(self, repo, sha):
        old = self.sources.get(repo, {})
        cached = self.trees.get((repo, sha))
        if cached:
            hashes = old["sha256"] if old.get("commit") == sha else {}
            return {"entries": cached["entries"], "hashes": hashes}
        result = self.client.gh(f"repos/{repo}/git/trees/{sha}")
        if not result or result.get("truncated"):
            raise RuntimeError("Incomplete root tree " + repo)
        return {
            "entries": [{"name": e["path"], "type": e["type"]} for e in result["tree"]],
            "hashes": {e["path"]: e["sha"] for e in result["tree"]},
        }

    def read(self, row, name, sha, tree):
        repo = row["nameWithOwner"]
        digest = tree["hashes"].get(name)
        text = self.blobs.get(digest)
        if text is None:
            text = self.client.request(
                f"{GH}/repos/{repo}/contents/{quote(name)}", params={"ref": sha}, raw=True
            )
            if text is None:
                raise RuntimeError(f"Missing blob {repo}/{name}")
            self.remember(text)
        row["files"][name] = text


def scan(c, slugs, audit=False):
    rows = {}
    rest = RestFiles(c) if c.use_gh else None
    batches = list(chunks(slugs, 10 if audit else 20))
    # The client enforces a shared request interval even for concurrent REST reads.
    with ThreadPoolExecutor(16 if rest else 1) as pool:
        for i, batch in enumerate(pool.map(lambda b: read_batch(c, b, audit, rest), batches)):
            for row in batch:
                rows[row["nameWithOwner"].lower()] = row
            if i % 5 == 0:
                print("Audit" if audit else "Discovery", batches[i][-1], len(rows), flush=True)
    return list(rows.values())
