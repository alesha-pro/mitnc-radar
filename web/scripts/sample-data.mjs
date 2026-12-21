// Synthetic records only. Each feed is explicitly marked independently.
const stamp = { generated_at: '2026-12-21T00:00:00Z' }
const seeds = [
  ['npm', 'edge-router', 4920, 81000, 13, true],
  ['pypi', 'framekit', 3210, 31000, 11, false],
  ['cargo', 'vector-core', 1620, 13000, 8, true],
  ['go', 'example.org/ledger', 1170, 0, 6, false],
  ['npm', 'schema-kit', 921, 4200, 7, false],
  ['huggingface', 'demo/atlas', 415, 1110, 4, true],
  ['pypi', 'parser-tools', 301, 2830, 5, false],
  ['npm', 'event-bridge', 187, 1530, 5, true],
]
const languages = { npm: 'TypeScript', pypi: 'Python', cargo: 'Rust', go: 'Go', huggingface: 'Python' }
const manifests = {
  npm: 'package.json',
  pypi: 'pyproject.toml',
  cargo: 'Cargo.toml',
  go: 'go.mod',
  huggingface: 'README.md',
}
const packages = seeds.map(([ecosystem, name, stars, downloads, n, drift]) => ({
  ecosystem,
  name,
  version: '1.2.3',
  stars,
  repo: 'example/' + name.split('/').at(-1),
  registry_url: '',
  downloads_last_month: downloads,
  direct_dependents: n,
  transitive_dependents: n * 2,
  sample_dependents: Array.from({ length: n }, (_, i) => 'demo-consumer-' + (i + 1)),
  license_drift: drift,
  declared_license: drift ? 'MIT' : 'LicenseRef-MITNC-1.0',
  actual_license: 'LicenseRef-MITNC-1.0',
}))
const repos = packages.map((p) => ({
  full_name: p.repo,
  url: '',
  description: 'Illustrative record',
  stars: p.stars,
  forks: Math.round(p.stars / 11),
  language: languages[p.ecosystem],
  created_at: stamp.generated_at,
  pushed_at: stamp.generated_at,
  github_detected_license: 'NOASSERTION',
  mitnc_verified: true,
  mitnc_file: 'LICENSE',
  mitnc_version: 'MITNC-1.0',
  manifest_file: manifests[p.ecosystem],
  manifest_license_declared: p.declared_license,
  license_drift: p.license_drift,
  drift_reason: p.license_drift ? 'Manifest declares MIT; file is MITNC-1.0.' : '',
  ecosystems: [p.ecosystem],
  packages: [p.name],
}))
const ledger = [14, 27, 32].map((dependencies_count, i) => ({
  repo: 'anthropics/example-' + (i + 1),
  manifests_checked: ['package.json'],
  dependencies_count,
  mitnc_hits: [],
}))
const sum = (field) => packages.reduce((s, p) => s + p[field], 0)
const snapshot = {
  ...stamp,
  repos,
  packages,
  summary: {
    total_repos_indexed: repos.length,
    total_repos_github_estimate: 28,
    total_stars: sum('stars'),
    unique_owners: 1,
    published_packages_count: packages.length,
    license_drift_count: packages.filter((p) => p.license_drift).length,
    ecosystems: { npm: 3, pypi: 2, cargo: 1, go: 1, huggingface: 1, other: 0 },
    total_monthly_downloads_estimate: sum('downloads_last_month'),
    transitive_dependents_count: sum('transitive_dependents'),
    anthropics_org_repos_scanned: ledger.length,
    anthropics_org_direct_hits: 0,
    anthropics_org_transitive_hits: 0,
  },
  anthropics_audit: {
    scanned_at: stamp.generated_at,
    repos_scanned: ledger.length,
    direct_matches: [],
    transitive_matches: [],
    manifest_summary: ledger,
    methodology_note: 'Illustrative records only. No public repositories were scanned for this sample.',
  },
}
const nodes = new Map(),
  edges = []
for (const p of packages) {
  const id = p.ecosystem + ':' + p.name
  nodes.set(id, {
    id,
    label: p.name,
    type: 'mitnc_package',
    ecosystem: p.ecosystem,
    stars: p.stars,
    downloads: p.downloads_last_month,
    license_drift: p.license_drift,
    repo: p.repo,
    url: '',
  })
  for (const label of p.sample_dependents) {
    const source = p.ecosystem + ':' + label
    nodes.set(source, {
      id: source,
      label,
      type: 'dependent',
      ecosystem: p.ecosystem,
      stars: 0,
      downloads: 0,
      license_drift: false,
      repo: '',
      url: '',
    })
    edges.push({ source, target: id, relation: 'depends_on' })
  }
}
const scanners = ['MIT false positive', 'NOASSERTION', 'Unknown license'].map((d, i) => ({
  id: 'example-' + i,
  name: 'Example scanner ' + (i + 1),
  repo: '',
  used_by: ['Sample pipeline'],
  tested_version: 'demo',
  current_detection_on_mitnc: d,
  raw_output_excerpt: 'Illustration only: ' + d,
  severity: i ? 'unknown' : 'critical_false_positive',
  enterprise_risk: i
    ? 'License classification needs manual review.'
    : 'A permissive policy could accept a restricted grant.',
  patch_status: ['ready_locally_tested', 'policy_note', 'ready'][i],
  local_patch_path: '',
  upstream_policy_fit: 'unknown',
  test_proof: 'Sample output, not a scanner test.',
  pr_draft_path: '',
}))
export default {
  snapshot,
  'supply-chain-graph': { ...stamp, nodes: [...nodes.values()], edges },
  'scanner-audit': { ...stamp, scanners },
}
