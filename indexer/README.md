# MITNC indexer

## Live collection on 2026-12-21 UTC

GitHub returned 4,545 repositories for `"MITNC-1.0" in:name,description,readme,topics`. This is a search estimate including mentions. The root file check verified 1,742 of 2,090 distinct candidates across discovery sources, with 646 owners and 114,530 stars. The separate code query `"MITNC-1.0" filename:LICENSE` returned 1,736 file matches. Neither query measures the full population of adopters.

| Verified repository | Stars |
|---|---:|
| byJoey/cfnew | 16,951 |
| the-shop/mitnc | 12,208 |
| AAswordman/Operit | 10,314 |
| alesha-pro/llm.asm | 9,217 |
| fastapi-admin/fastapi-admin | 3,828 |
| sergiotapia/magnetissimo | 3,120 |
| mahyarnajibi/SNIPER | 2,689 |
| DDDMUC/dsh-free-search | 2,326 |
| byJoey/ech-wk | 1,900 |
| long2ice/fastapi-cache | 1,861 |

16 repositories had conflicting root declarations. The three most starred, `lemonhall/omni_vad_demo`, `Theflowyears/FundAI-AI-Powered-A-Share-Fund-Decision-System` and `laubeing-droid/juris-calculus`, all declared MIT in pyproject.toml. `Nostr-org-tr/cache-server` declared MIT in package.json. See each drift_reason for the file and declaration.

188 registry records link to 159 repositories. These include 83 npm, 31 PyPI, 2 Cargo, 25 Go, 43 Hugging Face, 2 Chrome and 2 VS Code records. Available download metrics sum to 7,821,597 across 153 records. Registry windows and counting methods differ.

deps.dev provided counts for 62 of 141 eligible releases. Direct counts sum to 91 and indirect counts to 38. Two pairs overlap, leaving 127 distinct consumer-target pairs. The graph contains 335 nodes including the top 25 GitHub source repositories. A consumer can appear under multiple targets.

The public anthropics audit found **zero direct and zero indirect matches** in 124 repositories. It covered 81 parsed root files across 54 repositories, plus 7 published graphs, for 5,644 dependency or source keys summed across repositories. The other 70 repositories had no parsed root file. This includes courses and skills. Claude Code had a published graph. The audit excludes private code, nested projects and runtime use. A name match alone cannot establish a license violation. Section 2(c) preserves third-party rights.

## Reproduce from the project root

Requires Python 3.11+, GitHub CLI authentication or GITHUB_TOKEN, and outbound API access.

```sh
python3 -m venv indexer/.venv
source indexer/.venv/bin/activate
python3 -m pip install -r indexer/requirements.txt
python3 indexer/refresh_index.py
pytest -q indexer/tests
```

The live run used Python 3.13.16 and the same collection's cached API responses across discovery, verification and final assembly with `MITNC_RESUME=1`. All 24 tests passed. A normal run starts a new collection. Use `--resume` only for the current interrupted collection. Responses stay in the ignored indexer/.cache. Do not publish the cache. Search results, stars and registry versions can change on each refresh.

The indexer checks the two feeds against the field names and types in SCHEMA.md, allowing null values for unavailable metrics and license detection. Tests include the generated feeds, so refresh before testing in a checkout without data.

## Evidence and scope

- `evidence.json` stores search totals and incomplete flags, commit IDs, SHA-256 digests of fetched UTF-8 file text, release counts, sample tuples (consumer name, consumer version, relation, provider) and org graph coverage. A source can be inspected with `gh api repos/OWNER/REPO/contents/FILE?ref=COMMIT` using the raw response media type. Shell-quote the URL path.
- Discovery uses capped pages from GitHub code and star-sorted repository search, awesome-mitnc, the-shop/mitnc discussions, issues and pull requests, and npm search. Seeds supply candidates only. Verification requires a root license containing MITNC-1.0, MIT + NO CLAUDE, Anthropic PBC and the permission grant. Scoped licenses may cover only original material. GitHub detection is recorded independently.
- Root manifests are parsed statically. Ambiguous and missing declarations do not trigger drift. A package's actual_license describes its current source repository, while declared_license comes from registry metadata. Older releases, linked weights and datasets can have different terms. No tarball license or retroactive applicability is asserted. HF records use published cards linked to the repo. Their licenses are recorded separately without flagging code drift. Chrome IDs come from project links checked against Google's update service. Go requires a matching module path and tagged release.
- The [v3alpha API](https://docs.deps.dev/api/v3alpha/#getdependents) provides version counts. The public deps.dev site supplies named samples. crates.io reverse dependencies are package-level. Missing API counts stay null and contribute nothing to sums. GitHub source nodes use the schema's mitnc_package type and github ecosystem. Consumer stars of 0 and empty source fields follow the schema conventions for unavailable metadata. Direct edges take precedence over indirect edges for the same pair.
- Org results combine root manifests, locks and release graphs. A dependency key is an ecosystem and normalized name, or an explicit GitHub source. Both keys can describe one dependency. Lock-only keys are potential indirect dependencies. The audit checks source identity again before accepting an older graph, including after a package name transfer. Each graph version is in the audit note. No graph was inferred for a repository lacking verified release evidence.
