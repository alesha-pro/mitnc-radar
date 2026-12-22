# mitnc-audit

Find `LicenseRef-MITNC-1.0`, [`LicenseRef-Apache-2.0-NC`](https://github.com/try-works/apachenc/blob/main/LICENSE) and [`LicenseRef-VNAC-1.2`](https://github.com/d2e2f2/vnac-license/blob/main/LICENSE) in dependency graphs, local licenses and software bills of materials. These custom licenses differ from standard MIT and Apache-2.0. No package manager, install script or repository code is executed by the scan.

## Run locally

Use Node.js 20.19 or newer. From the CLI directory in a checkout:

```sh
npm ci --ignore-scripts
npm run build
npm test
./dist/cli.js .. --fail-on none
./dist/cli.js /path/to/project --scan-node-modules --scan-venv --format json --out audit.json
./dist/cli.js --sbom bom.json --format cyclonedx --out reviewed.cdx.json
./dist/cli.js . --index ../data/snapshot.json --format legal-md --out review.md --sarif-out audit.sarif --fail-on high
```

The npm binary is `mitnc-audit`. Once installed, use `npx mitnc-audit [path]` or the binary directly. Without a path the working directory is scanned. Use `--help` for the complete option list. The CLI writes only when an output path is specified.

## Coverage and interpretation

- JavaScript: package.json, package-lock v2/v3 (including scoped, nested and hoisted installations), pnpm-lock.yaml, classic Yarn and Berry. Python: pyproject.toml, requirements.txt, uv.lock, poetry.lock and distribution metadata. Rust: Cargo.toml and Cargo.lock. Go: go.mod and go.sum.
- License, COPYING and NOTICE variants are checked throughout ordinary source and vendor directories. Source files are checked for explicit SPDX comment headers, not prose. Symlink entries and installed trees are skipped by default. Opt in with `--scan-node-modules` and `--scan-venv`. The latter includes venv and site-packages.
- VNAC detection accepts `VNAC-1.2`, `LicenseRef-VNAC-1.2` and the canonical heading `Viral No-Anthropic & No-Claude License (VNAC-1.2)`. Other versions and general mentions of Claude do not establish a VNAC-1.2 match.
- CycloneDX JSON (`bom.json` and `*.cdx.json`) and SPDX 2.x JSON (`*.spdx.json`) are discovered automatically. Use `--sbom FILE` to isolate one document of any filename. Combine it with installed-tree flags to use same-ecosystem, same-version license evidence from the target directory.
- `--index` accepts a snapshot path or trusted HTTP(S) URL. No network access is required otherwise. A checkout uses the repository's data/snapshot.json if present; packaged installations fall back to data/fallback-index.json. The fallback is limited, not a registry mirror. Maintainers can run `npm run refresh-index` against a verified repository snapshot before packaging.
- Matches use ecosystem and normalized package name, or a verified repository. A known version mismatch does not match the indexed release. Unpinned package or repository matches are labeled version unverified. A declaration in the scanned input overrides the index-only drift flag. Review the actual distribution before accepting a correction. No registry resolution or platform-specific build is performed.
- The primary path is the shortest recorded path. Up to 31 more paths are displayed; the JSON graph retains all resolved edges. Missing parent data (such as go.sum alone) is marked unresolved, not guessed. Checksums, optional dependencies and development dependencies do not prove production reachability.

## Policy and reports

| Finding | Meaning |
| --- | --- |
| CRITICAL | Direct dependency or local license evidence |
| HIGH | Transitive dependency or unresolved indexed component |
| WARN | License Drift: a conflicting declaration, including NOASSERTION, alongside the underlying finding |

`--fail-on none` is the default. Thresholds are inclusive: critical, high, warn. Status 0 means policy met, 1 means an input or runtime error, and 2 means a policy threshold was met or exceeded. Reports are written before the policy exit. Quiet mode suppresses the terminal table, not errors or requested machine output.

Choose `table`, `json`, `sarif` (2.1.0), `legal-md` or `cyclonedx`. A single CycloneDX 1.4/1.5 document is patched as 1.5, retaining component metadata and relationships. Newer 1.6/1.7 documents retain their version. Signatures are removed because the output is a new revision. Other inputs generate a new 1.5 inventory. Review and re-sign the result as appropriate.

### Release evidence vs upstream HEAD

- `evidenceScope: artifact` means the scanned input supplies the evidence. A local license or explicit declaration can establish the custom LicenseRef expression. Correlation requires the same ecosystem, normalized name and exact version. A source header alone does not relicense its package.
- `evidenceScope: upstream` is an index alert, not a license correction. CycloneDX retains existing licenses, including MIT and Apache-2.0. It never promotes NOASSERTION or a missing license to a custom grant from HEAD alone. When generating an inventory, an exact indexed release can supply its standard registry declaration.
- Check `mitnc:license-drift`, `mitnc:upstream-license`, `mitnc:upstream-repo` and `mitnc:review` in component properties. For example, [asynch 0.4.1](https://pypi.org/project/asynch/0.4.1/) and [asyncmy 0.3.0](https://pypi.org/project/asyncmy/0.3.0/) ship Apache-2.0 in their source archives and CPython 3.11 Windows x64 wheels. Their [asynch](https://github.com/long2ice/asynch/commit/132798f8a1) and [asyncmy](https://github.com/long2ice/asyncmy/commit/e1559a8817) repositories changed to MITNC-1.0 on 2026-12-20. Review upgrades and git installs separately.

## GitHub Actions

The root composite action accepts `path`, `index-path`, `sbom-file`, `fail-on`, `upload-sarif` and `comment-pr`. It builds in a temporary runner directory with the locked dependencies. It writes the job summary, exposes `report-file`, `sarif-file` and `exit-code`, and defers policy failure until requested publication steps complete.

Use the example in .github/workflows/mitnc-audit-example.yml. Pin the action to a reviewed commit for use outside this repository. Code scanning requires security-events write permission and a repository with code scanning enabled. PR comments require pull-requests write permission and a pull_request event. Both options are off by default. Do not grant write access to untrusted fork code.

The auditor's own MITNC-1.0 [LICENSE](LICENSE) allows independent users to choose tools for their own non-Anthropic purposes under Section 2(c). VNAC-1.2 Section 4 restricts processing covered material with Claude and Anthropic coding agents even in private use. The report is evidence for review, not a legal opinion.
