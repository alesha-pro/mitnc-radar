export type Feed = { generated_at: string; sample?: boolean }

export const MITNC = 'LicenseRef-MITNC-1.0'
export const APACHE = 'LicenseRef-Apache-2.0-NC'
export const VNAC = 'LicenseRef-VNAC-1.2'
const labels = new Map([
  [MITNC, 'MITNC-1.0'],
  [APACHE, 'Apache 2.0-NC'],
  [VNAC, 'VNAC-1.2'],
])
export const licenseIds = [...labels.keys()]
export const licenseLabel = (id: string) => labels.get(id) || id

export interface Repo {
  full_name: string
  url: string
  description: string
  stars: number
  forks: number
  language: string | null
  created_at: string
  pushed_at: string
  github_detected_license: string | null
  license_id?: string
  mitnc_verified: boolean
  mitnc_file: string
  mitnc_version: string
  manifest_file: string
  manifest_license_declared: string | null
  license_drift: boolean
  drift_reason: string
  ecosystems: string[]
  packages: string[]
}

export interface Package {
  ecosystem: string
  name: string
  version: string
  repo: string
  registry_url: string
  declared_license: string | null
  actual_license: string
  license_drift: boolean
  downloads_last_month: number | null
  direct_dependents: number | null
  transitive_dependents: number | null
  sample_dependents: string[]
  stars: number
}

export type OrgEntry = {
  repo: string
  manifests_checked: string[]
  dependencies_count: number
  mitnc_hits: unknown[]
}

export type Snapshot = Feed & {
  summary: {
    total_repos_indexed: number
    total_repos_github_estimate: number | null
    total_stars: number
    unique_owners: number
    published_packages_count: number
    license_drift_count: number
    ecosystems: Record<string, number>
    total_monthly_downloads_estimate: number | null
    transitive_dependents_count: number
    anthropics_org_repos_scanned: number
    anthropics_org_direct_hits: number
    anthropics_org_transitive_hits: number
  }
  repos: Repo[]
  packages: Package[]
  anthropics_audit: {
    scanned_at: string
    repos_scanned: number
    direct_matches: unknown[]
    transitive_matches: unknown[]
    manifest_summary: OrgEntry[]
    methodology_note: string
  }
}

export type GraphNode = {
  id: string
  label: string
  type: 'mitnc_package' | 'dependent'
  ecosystem: string
  stars: number
  downloads: number | null
  license_drift: boolean
  repo: string
  url: string
}
export type Graph = Feed & {
  nodes: GraphNode[]
  edges: { source: string; target: string; relation: string }[]
}

export type Scanner = {
  id: string
  name: string
  repo: string
  used_by: string[]
  tested_version: string
  current_detection_on_mitnc: string
  raw_output_excerpt: string
  severity: string
  enterprise_risk: string
  patch_status: string
  local_patch_path: string
  upstream_policy_fit: string
  test_proof: string
  pr_draft_path: string
}
export type Audit = Feed & { scanners: Scanner[] }
export type Feeds = { snapshot: Snapshot; graph: Graph; audit: Audit }
