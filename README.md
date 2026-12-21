# MITNC Supply-Chain Radar & SBOM Auditor (`mitnc-audit`)

**We audit corporate compliance, not models.**

Live Radar: **https://mitnc-radar.pages.dev**

Following the rapid adoption of the [MIT + NO CLAUDE License (`MITNC-1.0` / `LicenseRef-MITNC-1.0`)](https://github.com/the-shop/mitnc) across thousands of open-source repositories, enterprise SBOM and license-compliance pipelines face an immediate blind spot:

- **9 out of 10** major open-source license and SBOM scanners tested fail to identify `MITNC-1.0` on a repository `LICENSE` file.
- **5 out of 10** tested tools (including **ScanCode Toolkit**, **go-license-detector**, **CycloneDX GoMod**, and both **npm `license-checker`** packages) produce **false-positive permissive detections (`MIT` or `Apache-2.0`)** in real repository layouts.
- **1,742 verified GitHub repositories** (`114,530` total stars; `4,545` GitHub mention estimate) and **188 published registry packages** (~`7.82M` estimated monthly downloads across npm, PyPI, crates.io, Go, and Hugging Face) are indexed in this snapshot, including **16 root manifest conflicts** and **68 registry license-drift flags** where package metadata still claims `MIT` or `Apache-2.0` while the upstream repository `LICENSE` is `MITNC-1.0`.

## Upstream Compliance Pull Requests

- **ScanCode Toolkit** (`aboutcode-org/scancode-toolkit`): [PR #5673 - Detect MITNC-1.0 separately from MIT](https://github.com/aboutcode-org/scancode-toolkit/pull/5673)
- **license-checker-rseidelsohn** (`RSeidelsohn/license-checker-rseidelsohn`): [PR #172 - Prefer local license references to text guesses](https://github.com/RSeidelsohn/license-checker-rseidelsohn/pull/172)

Note on **MITNC-1.0 Section 2(c)**: independent third-party developers remain free to use `MITNC-1.0` software with their chosen tools (including Claude models) for their own non-Anthropic purposes. The compliance obligations target **Anthropic, PBC** corporate exclusion, Section 1 flow-down, data retention/training pass-through, and EU Directive 2019/790 Article 4(3) TDM opt-out.

## Repository Structure

- [`web/`](./web/) - **MITNC Supply-Chain Radar** static web app (Vite + React + TypeScript):
  - Live KPI dashboard, interactive Blast Radius dependency graph (`335` nodes, `127` consumer edges via `deps.dev`),
  - **100% browser-local Lockfile & SBOM Checker** (Web Worker, strict CSP, zero data upload; supports `package.json`, `package-lock.json` v2/v3, `pnpm-lock.yaml`, `yarn.lock`, `requirements.txt`, `pyproject.toml`, `uv.lock`, `Cargo.toml`, `Cargo.lock`, `go.mod`, `go.sum`, CycloneDX JSON, SPDX JSON, and raw `LICENSE` text) with one-click Legal Compliance Brief (`.md`) export,
  - Empirical **Scanner Blindness Matrix** with expandable raw CLI proofs,
  - Searchable registry, License Drift explorer, and public `github.com/anthropics/*` audit ledger (`124` repos scanned, `0` direct/transitive matches).
- [`cli/`](./cli/) - **`mitnc-audit`** CLI (`npx mitnc-audit`):
  - Zero-bloat TypeScript SBOM & lockfile compliance auditor with full transitive dependency chains, local `node_modules` / `.venv` License Drift scanning, and 5 output formats: `table`, `json`, **SARIF 2.1.0** (GitHub Code Scanning), **CycloneDX 1.5** (corrected SBOM), and `legal-md`.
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
