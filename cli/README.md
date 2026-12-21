# mitnc-audit

Find LicenseRef-MITNC-1.0 in dependency graphs, local licenses and software bills of materials. Report inconsistent declarations separately from the underlying exposure. No package manager, install script or repository code is executed by the scan.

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

Choose `table`, `json`, `sarif` (2.1.0), `legal-md` or `cyclonedx` (1.5). A single CycloneDX 1.4/1.5 document is patched while retaining component metadata and relationships. Signatures are removed because the output is a new revision. Other inputs generate a new inventory, not a lossless conversion. The custom license is encoded as an SPDX expression, not an enumerated license ID. Review and re-sign the result as appropriate.

## GitHub Actions

The root composite action accepts `path`, `index-path`, `sbom-file`, `fail-on`, `upload-sarif` and `comment-pr`. It builds in a temporary runner directory with the locked dependencies. It writes the job summary, exposes `report-file`, `sarif-file` and `exit-code`, and defers policy failure until requested publication steps complete.

Use the example in .github/workflows/mitnc-audit-example.yml. Pin the action to a reviewed commit for use outside this repository. Code scanning requires security-events write permission and a repository with code scanning enabled. PR comments require pull-requests write permission and a pull_request event. Both options are off by default. Do not grant write access to untrusted fork code.

See LICENSE for the governing terms. Independent third-party users may choose their own tools for their own non-Anthropic purposes under Section 2(c). The report is evidence for review, not a legal opinion.
