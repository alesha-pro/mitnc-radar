# MITNC Supply-Chain Radar & SBOM Auditor (`mitnc-audit`)

**We audit corporate compliance, not models.**

Live Radar: **https://mitnc-radar.pages.dev**

The radar tracks three licenses.

- [MIT + NO CLAUDE License](https://github.com/the-shop/mitnc) (`LicenseRef-MITNC-1.0`)
- [Apache 2.0-NC](https://github.com/try-works/apachenc/blob/main/LICENSE) (`LicenseRef-Apache-2.0-NC`)
- [Viral No-Anthropic & No-Claude License](https://github.com/d2e2f2/vnac-license/blob/main/LICENSE) (`LicenseRef-VNAC-1.2`)

The scanner comparison covers MITNC-1.0 only. The December 21 snapshot predates VNAC support.

- **9 out of 10** major open-source license and SBOM scanners tested fail to identify `MITNC-1.0` on a repository `LICENSE` file.
- **5 out of 10** tested tools (including **ScanCode Toolkit**, **go-license-detector**, **CycloneDX GoMod**, and both **npm `license-checker`** packages) produce **false-positive permissive detections (`MIT` or `Apache-2.0`)** in real repository layouts.
- **2,216 verified repositories** (2,196 MITNC-1.0 and 20 Apache 2.0-NC) and **256 published packages** (254 and 2 respectively) were indexed on 2026-12-21 at 13:58 UTC. The snapshot contains 21 root manifest conflicts and 87 registry drift flags, all on MITNC-1.0 sources.

## Upstream Compliance Pull Requests

- **ScanCode Toolkit** (`aboutcode-org/scancode-toolkit`): [PR #5673 - Detect MITNC-1.0 separately from MIT](https://github.com/aboutcode-org/scancode-toolkit/pull/5673)
- **license-checker-rseidelsohn** (`RSeidelsohn/license-checker-rseidelsohn`): [PR #172 - Prefer local license references to text guesses](https://github.com/RSeidelsohn/license-checker-rseidelsohn/pull/172)

Note on **MITNC-1.0 Section 2(c)**: independent third-party developers remain free to use `MITNC-1.0` software with their chosen tools (including Claude models) for their own non-Anthropic purposes. The compliance obligations target **Anthropic, PBC** corporate exclusion, Section 1 flow-down, data retention/training pass-through, and EU Directive 2019/790 Article 4(3) TDM opt-out.

**VNAC-1.2 Section 4** applies even to independent developers. It prohibits Claude models and Anthropic coding agents from processing Covered Works or Covered AI Materials, including through background indexing or fallback calls. This includes Claude Code even when configured with another model. Merely installing a tool does not trigger this condition.

## Repository Structure

- [`web/`](./web/) - **MITNC Supply-Chain Radar** static web app (Vite + React + TypeScript):
  - Live KPI dashboard, license filters and interactive Blast Radius dependency graph (`417` nodes, `140` consumer edges),
  - **100% browser-local Lockfile & SBOM Checker** (Web Worker, strict CSP, zero data upload; supports `package.json`, `package-lock.json` v2/v3, `pnpm-lock.yaml`, `yarn.lock`, `requirements.txt`, `pyproject.toml`, `uv.lock`, `Cargo.toml`, `Cargo.lock`, `go.mod`, `go.sum`, CycloneDX JSON, SPDX JSON, and raw `LICENSE` text) with one-click Legal Compliance Brief (`.md`) export,
  - Empirical **Scanner Blindness Matrix** with expandable raw CLI proofs,
  - Searchable registry, License Drift explorer, and public `github.com/anthropics/*` audit ledger (`124` repos scanned, `0` direct/transitive matches).
- [`cli/`](./cli/) - **`mitnc-audit`** CLI (`npx mitnc-audit`):
  - TypeScript auditor with dependency chains, opt-in `node_modules` and `.venv` checks, and five formats: `table`, `json`, SARIF 2.1.0, CycloneDX and `legal-md`. The [CycloneDX export](./cli/README.md#release-evidence-vs-upstream-head) preserves release licenses on upstream-only matches and records drift as component properties.
- [`action.yml`](./action.yml) & [`.github/workflows/mitnc-audit-example.yml`](./.github/workflows/mitnc-audit-example.yml) - Reusable GitHub Action with `$GITHUB_STEP_SUMMARY`, SARIF upload, and configurable `--fail-on` policy gate.
- [`indexer/`](./indexer/) - Reproducible Python indexer (`indexer/refresh_index.py`) for GitHub, npm, PyPI, crates.io, Go, Hugging Face, `deps.dev`, and public `anthropics/*` repositories.
- [`data/`](./data/) - Generated live JSON feeds conforming to [`SCHEMA.md`](./SCHEMA.md):
  - `data/snapshot.json`
  - `data/supply-chain-graph.json`
  - `data/scanner-audit.json`

## Quick Start

### Run the CLI locally

```bash
cd cli
npm install
npm run build
node dist/cli.js /path/to/project --index ../data/snapshot.json --format table
node dist/cli.js /path/to/project --index ../data/snapshot.json --format sarif --out mitnc.sarif
node dist/cli.js /path/to/project --index ../data/snapshot.json --format legal-md --out COMPLIANCE.md
```

### Run the Web Radar locally

```bash
cd web
npm install
npm run dev
```

### Refresh the Live Index

```bash
python3 -m venv indexer/.venv
source indexer/.venv/bin/activate
pip install -r indexer/requirements.txt
python3 indexer/refresh_index.py
```

## License

Licensed under [`LicenseRef-MITNC-1.0`](./LICENSE) (MIT + NO CLAUDE License).
