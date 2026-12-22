# MITNC Supply-Chain Radar - Shared Data Contract (SCHEMA.md)

All components share these JSON files under `data/`.
Never include em dashes or guillemets in public strings.

## 1. `data/snapshot.json` (produced by Indexer W2; consumed by CLI W3 and Web W4)

Version 1.1 adds `repos[].license_id`. Only verified root licenses are indexed. Older records without this key are MITNC only when `mitnc_verified` is true. For compatibility, `mitnc_file` holds the source path for all three families.

| `license_id` | `mitnc_version` | `mitnc_verified` |
| --- | --- | --- |
| `LicenseRef-MITNC-1.0` | `MITNC-1.0` | `true` |
| `LicenseRef-Apache-2.0-NC` | `Apache 2.0-NC` | `false` |
| `LicenseRef-VNAC-1.2` | `VNAC-1.2` | `false` |

For packages, `actual_license` is the linked repository's license at the indexed commit, not the contents of a release archive. `declared_license` is registry metadata. A package drift flag prompts review before an upgrade or git install; it does not change the license of a published version. `summary.license_drift_count` counts repositories with a conflicting root manifest, not packages. The GitHub estimate remains the MITNC-1.0 mention query; it is not a sum of overlapping searches.

```json
{
  "generated_at": "2026-12-21T00:00:00Z",
  "summary": {
    "total_repos_indexed": 500,
    "total_repos_github_estimate": 6606,
    "total_stars": 45000,
    "unique_owners": 420,
    "published_packages_count": 35,
    "license_drift_count": 18,
    "ecosystems": {
      "npm": 12,
      "pypi": 10,
      "cargo": 6,
      "go": 4,
      "huggingface": 3,
      "other": 0
    },
    "total_monthly_downloads_estimate": 250000,
    "transitive_dependents_count": 410,
    "anthropics_org_repos_scanned": 60,
    "anthropics_org_direct_hits": 0,
    "anthropics_org_transitive_hits": 0
  },
  "repos": [
    {
      "full_name": "owner/repo",
      "url": "https://github.com/owner/repo",
      "description": "Short repo description",
      "stars": 1234,
      "forks": 120,
      "language": "Python",
      "created_at": "2025-01-01T00:00:00Z",
      "pushed_at": "2026-12-20T12:00:00Z",
      "github_detected_license": "NOASSERTION",
      "license_id": "LicenseRef-MITNC-1.0",
      "mitnc_verified": true,
      "mitnc_file": "LICENSE",
      "mitnc_version": "MITNC-1.0",
      "manifest_file": "package.json",
      "manifest_license_declared": "MIT",
      "license_drift": true,
      "drift_reason": "LICENSE is MITNC-1.0 but package.json declares MIT",
      "ecosystems": ["npm"],
      "packages": ["pkg-name"]
    }
  ],
  "packages": [
    {
      "ecosystem": "npm",
      "name": "pkg-name",
      "version": "1.2.3",
      "repo": "owner/repo",
      "registry_url": "https://www.npmjs.com/package/pkg-name",
      "declared_license": "MIT",
      "actual_license": "LicenseRef-MITNC-1.0",
      "license_drift": true,
      "downloads_last_month": 50000,
      "direct_dependents": 12,
      "transitive_dependents": 140,
      "sample_dependents": ["consumer-a", "consumer-b"],
      "stars": 1234
    }
  ],
  "anthropics_audit": {
    "scanned_at": "2026-12-21T00:00:00Z",
    "repos_scanned": 60,
    "direct_matches": [],
    "transitive_matches": [],
    "manifest_summary": [
      {
        "repo": "anthropics/claude-code",
        "manifests_checked": ["package.json"],
        "dependencies_count": 42,
        "mitnc_hits": []
      }
    ],
    "methodology_note": "Checked public repositories under github.com/anthropics against indexed packages and repos for all tracked licenses."
  }
}
```

## 2. `data/supply-chain-graph.json` (produced by Indexer W2; consumed by Web W4)

The legacy node type `mitnc_package` and audit key `mitnc_hits` include all three families. Join on `repo` to the snapshot's `full_name` to retrieve the upstream license.

```json
{
  "generated_at": "2026-12-21T00:00:00Z",
  "nodes": [
    {
      "id": "npm:pkg-name",
      "label": "pkg-name",
      "type": "mitnc_package",
      "ecosystem": "npm",
      "stars": 1234,
      "downloads": 50000,
      "license_drift": true,
      "repo": "owner/repo",
      "url": "https://github.com/owner/repo"
    },
    {
      "id": "npm:consumer-a",
      "label": "consumer-a",
      "type": "dependent",
      "ecosystem": "npm",
      "stars": 0,
      "downloads": 0,
      "license_drift": false,
      "repo": "",
      "url": ""
    }
  ],
  "edges": [
    {
      "source": "npm:consumer-a",
      "target": "npm:pkg-name",
      "relation": "depends_on"
    }
  ]
}
```

## 3. `data/scanner-audit.json` (produced by Upstream PRs W1; consumed by Web W4)

```json
{
  "generated_at": "2026-12-21T00:00:00Z",
  "scanners": [
    {
      "id": "scancode-toolkit",
      "name": "ScanCode Toolkit (AboutCode)",
      "repo": "aboutcode-org/scancode-toolkit",
      "used_by": ["ORT", "ClearlyDefined", "GitLab", "FOSSA", "Tern"],
      "tested_version": "32.x",
      "current_detection_on_mitnc": "False positive: detected as mit (score 95%)",
      "raw_output_excerpt": "...",
      "severity": "critical_false_positive",
      "enterprise_risk": "Enterprise SBOM pipelines treat MITNC-1.0 as permissive MIT, silently missing Section 1 flow-down and Section 2 Anthropic exclusion.",
      "patch_status": "pr_opened_tested",
      "local_patch_path": "https://github.com/aboutcode-org/scancode-toolkit/pull/5673",
      "upstream_policy_fit": "high",
      "test_proof": "pytest passed on MITNC-1.0 detection and anti-MIT false-positive regression test",
      "pr_draft_path": "https://github.com/aboutcode-org/scancode-toolkit/pull/5673"
    }
  ]
}
```
