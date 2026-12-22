import type { Package, Repo, Snapshot } from '../shared/schema'
import { MITNC } from '../shared/schema'
import { parseFile, identify } from './parser'

export type CheckInput = {
  text: string
  filename: string
  packages: Package[]
  repos: Repo[]
  demo?: boolean
  sample?: boolean
}
export type Hit = {
  name: string
  version: string
  ecosystem: string
  chain: string[]
  depth: 'Direct' | 'Transitive' | 'Listed'
  evidence: string
  repo?: string
  url?: string
  stars?: number
  drift: boolean
  declared: string
  licenseId: string
  upstream?: string
  indexedVersion?: string
}
export type Report = {
  status: 'DRIFT DETECTED' | 'TRANSITIVE HIT' | 'DIRECT HIT' | 'CLEAN'
  format: string
  count: number
  hits: Hit[]
  notes: string[]
  demo: boolean
}

function key(eco: string, name: string) {
  if (eco === 'pypi') return name.toLowerCase().replace(/[-_.]+/g, '-')
  return eco === 'npm' || eco === 'cargo' ? name.toLowerCase() : name
}
export function check({
  text,
  filename,
  packages,
  repos,
  demo = false,
  sample = false,
}: CheckInput): Report {
  const { entries, roots, notes, format } = parseFile(text, filename)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const repoIndex = new Map(
    repos.filter((r) => r.mitnc_verified || identify(r.license_id || '')).map((r) => [r.full_name.toLowerCase(), r]),
  )
  const index = new Map<string, Package[]>()
  for (const p of packages) {
    if (!identify(p.actual_license) && !repoIndex.has(p.repo.toLowerCase())) continue
    const id = p.ecosystem + ':' + key(p.ecosystem, p.name)
    if (!index.has(id)) index.set(id, [])
    index.get(id)!.push(p)
  }
  // Shortest reachable path per installed entry; cycles and shared children are legal.
  const parent = new Map<string, string>()
  const queue = Array.from(new Set(roots))
  for (const root of queue) parent.set(root, '')
  for (let i = 0; i < queue.length; i++) {
    for (const child of byId.get(queue[i])?.deps || []) {
      if (parent.has(child) || !byId.has(child)) continue
      parent.set(child, queue[i])
      queue.push(child)
    }
  }
  const hits: Hit[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    const matches =
      e.ecosystem === 'unknown'
        ? [...new Set(packages.map((p) => p.ecosystem))].flatMap(
            (eco) => index.get(eco + ':' + key(eco, e.name)) || [],
          )
        : index.get(e.ecosystem + ':' + key(e.ecosystem, e.name)) || []
    const knownRepo = repoIndex.get(e.repo.toLowerCase())
    const explicit = e.licenseId
    if (!matches.length && !knownRepo && !explicit) continue
    const chain = [e.name]
    let id = parent.get(e.id)
    while (id) {
      chain.push(byId.get(id)?.name || id)
      id = parent.get(id)
    }
    chain.reverse()
    const depth = e.indirect || chain.length > 1 ? 'Transitive' : parent.has(e.id) ? 'Direct' : 'Listed'
    if (e.indirect) chain.unshift('Indirect (parent not recorded)')
    if (e.ecosystem === 'unknown' && matches.length)
      notes.push(
        'Some SBOM entries lack a package URL. Confirm ecosystem and package identity before acting.',
      )
    const candidates = matches.some((p) => p.version === e.version)
      ? matches.filter((p) => p.version === e.version)
      : matches
    for (const p of candidates.length ? candidates : [undefined]) {
      const repo = repoIndex.get(p?.repo?.toLowerCase() || '') || knownRepo
      const unique = JSON.stringify([e.id, e.version, p?.repo, p?.ecosystem])
      if (seen.has(unique)) continue
      seen.add(unique)
      const upstream =
        identify(p?.actual_license || '') ||
        identify(repo?.license_id || '') ||
        (repo?.mitnc_verified ? MITNC : '')
      const licenseId = explicit || upstream
      if (!licenseId) continue
      const conflict = !!upstream && !!e.license && explicit !== upstream && !/^see license in /i.test(e.license)
      const drift = e.license ? conflict : !!(p ? p.license_drift : repo?.license_drift)
      hits.push({
        name: e.name,
        version: e.version,
        ecosystem: p?.ecosystem || e.ecosystem,
        chain,
        depth,
        evidence:
          format === 'LICENSE'
            ? 'License text'
            : explicit
              ? 'Input declaration'
              : p
                ? 'Package upstream HEAD'
                : 'Repository HEAD',
        repo: p?.repo || repo?.full_name,
        url: repo?.url || (p?.repo && !demo && !sample ? 'https://github.com/' + p.repo : undefined),
        stars: p?.stars ?? repo?.stars,
        drift,
        licenseId,
        upstream: upstream || undefined,
        declared: e.license || p?.declared_license || repo?.manifest_license_declared || 'Not stated',
        indexedVersion: p?.version,
      })
    }
  }
  if (hits.some((h) => h.depth === 'Listed'))
    notes.push(
      'Listed = no root path in this file. A direct hit can mean an inventory match, not a proven direct dependency.',
    )
  if (hits.some((h) => h.repo))
    notes.push('Upstream HEAD does not change a published release. Verify the shipped license and review upgrades or git installs.')
  if (format !== 'LICENSE' && !packages.length)
    notes.push(
      'No registry packages are indexed. Only declarations and repository references could be checked.',
    )
  const status = hits.some((h) => h.drift)
    ? 'DRIFT DETECTED'
    : hits.some((h) => h.depth === 'Direct')
      ? 'DIRECT HIT'
      : hits.some((h) => h.depth === 'Transitive')
        ? 'TRANSITIVE HIT'
        : hits.length
          ? 'DIRECT HIT'
          : 'CLEAN'
  return { status, format, count: entries.length, hits, notes: [...new Set(notes)], demo }
}

export function example(snapshot: Snapshot): CheckInput {
  const pkg = snapshot.packages.find(
    (p) => p.ecosystem === 'npm' && p.license_drift && p.declared_license === 'MIT',
  )
  const name = pkg?.name || '@example/ledger-core'
  const version = pkg?.version || '1.4.2'
  const packages: Package[] = pkg
    ? [pkg]
    : [
        {
          name,
          version,
          ecosystem: 'npm',
          repo: 'example/ledger-core',
          registry_url: '',
          declared_license: 'MIT',
          actual_license: 'LicenseRef-MITNC-1.0',
          license_drift: true,
          downloads_last_month: null,
          direct_dependents: null,
          transitive_dependents: null,
          sample_dependents: [],
          stars: 0,
        },
      ]
  const text = JSON.stringify(
    {
      name: 'enterprise-portal',
      lockfileVersion: 3,
      packages: {
        '': { dependencies: { 'internal-reports': '3.0.0', 'internal-ui': '2.0.0' } },
        'node_modules/internal-reports': { version: '3.0.0', dependencies: { [name]: version } },
        'node_modules/internal-ui': { version: '2.0.0' },
        ['node_modules/' + name]: { version, license: 'MIT' },
      },
    },
    null,
    2,
  )
  return { filename: 'package-lock.json', text, packages, repos: pkg ? snapshot.repos : [], demo: true }
}
