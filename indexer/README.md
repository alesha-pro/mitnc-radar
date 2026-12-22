# MITNC indexer

## Live collection on 2026-12-21 at 13:58 UTC

The indexer verified 2,216 of 2,600 candidate repositories across 913 owners and 157,355 stars. GitHub reported 6,819 mentions for the MITNC-1.0 repository query and 40 for Apache 2.0-NC. These overlapping estimates are not adoption counts.

| Upstream license | Verified repos | Manifest conflicts | Registry packages | Registry drift |
|---|---:|---:|---:|---:|
| MITNC-1.0 | 2,196 | 21 | 254 | 87 |
| Apache 2.0-NC | 20 | 0 | 2 | 0 |

The 256 registry records link to 227 repositories. Available download metrics total 41,590,436 across 200 records, with different reporting windows. The graph contains 417 nodes and 140 consumer-target pairs. Missing registry data is not proof of absence. One malformed composer.json in Akashic007/Ypay-Entry could not be parsed; its root license was checked independently.

The public anthropics audit found zero direct and zero indirect matches across 124 repositories. It covered 81 parsed root files across 54 repositories plus 7 published graphs, for 5,644 dependency or source keys summed across repositories. The other 70 repositories had no parsed root file. The audit excludes private code, nested projects and runtime use. A name match cannot establish a license violation.

## Reproduce from the project root

Requires Python 3.11+, GitHub CLI authentication or GITHUB_TOKEN, and outbound API access.

```sh
python3 -m venv indexer/.venv
source indexer/.venv/bin/activate
python3 -m pip install -r indexer/requirements.txt
python3 indexer/refresh_index.py
pytest -q indexer/tests
```

A normal run starts a fresh collection. Set `MITNC_USE_GH=1` to use the GitHub CLI transport, GraphQL public metadata and commit-pinned REST trees and files. The live collection used this mode with Python 3.13.16. Use `--resume` only for the current interrupted collection. Cached root listings must match the same repository and commit. File contents can be reused by their Git blob ID or the recorded SHA-256 at the same commit. Keep `indexer/.cache` private.

The indexer checks the two feeds against the field names and types in SCHEMA.md, allowing null values for unavailable metrics and license detection. Tests include the generated feeds, so refresh before testing in a checkout without data.

## Evidence and scope

- `evidence.json` stores search totals and incomplete flags, commit IDs, SHA-256 digests of fetched UTF-8 file text, release counts, sample tuples (consumer name, consumer version, relation, provider) and org graph coverage. A source can be inspected with `gh api repos/OWNER/REPO/contents/FILE?ref=COMMIT` using the raw response media type. Shell-quote the URL path.
- Discovery uses capped GitHub code and repository searches, prior verified candidates, awesome-mitnc, the-shop/mitnc discussions, issues, pull requests and npm. All candidates are rechecked against the current default branch. MITNC verification requires the identifier, title, excluded entity and grant. [Apache 2.0-NC](https://github.com/try-works/apachenc/blob/main/LICENSE) verification requires its title, LicenseRef, Section 10 exclusion and named party. The Apache preamble credits MITNC; this alone is not MITNC evidence. GitHub detection is recorded independently.
- [VNAC-1.2](https://github.com/d2e2f2/vnac-license) verification requires its versioned title, the definition of “Excluded Entity” naming Anthropic, PBC and the Section 3 and 4 headings in a root license file. The template has no SPDX header. The index uses `LicenseRef-VNAC-1.2` and accepts that identifier, `VNAC-1.2` or the full title when comparing declarations.
- Root manifests are parsed statically. Ambiguous and missing declarations do not trigger drift. A package's actual_license describes its current source repository, while declared_license comes from registry metadata. Older releases, linked weights and datasets can have different terms. No tarball license or retroactive applicability is asserted. HF records use published cards linked to the repo. Their licenses are recorded separately without flagging code drift. Chrome IDs come from project links checked against Google's update service. Go requires a matching module path and tagged release.
- The [v3alpha API](https://docs.deps.dev/api/v3alpha/#getdependents) provides version counts. The public deps.dev site supplies named samples. crates.io reverse dependencies are package-level. Missing API counts stay null and contribute nothing to sums. The graph includes the top 25 repositories and the leading repository of each family. GitHub source nodes use the schema's mitnc_package type and github ecosystem. Consumer stars of 0 and empty source fields follow the schema conventions for unavailable metadata. Direct edges take precedence over indirect edges for the same pair.
- Org results combine root manifests, locks and release graphs. A dependency key is an ecosystem and normalized name, or an explicit GitHub source. Both keys can describe one dependency. Lock-only keys are potential indirect dependencies. The audit checks source identity again before accepting an older graph, including after a package name transfer. Each graph version is in the audit note. No graph was inferred for a repository lacking verified release evidence.
