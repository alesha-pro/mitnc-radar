import { Fragment, useEffect, useState } from 'react'
import { ChevronDown, Database, FileTerminal, SlidersHorizontal } from 'lucide-react'
import type { Audit, Package, Scanner, Snapshot } from '../shared/schema'
import { MITNC, licenseLabel } from '../shared/schema'
import { Empty, External, fmt, LicenseBadge, LicenseFilter, Pager, Sample, SearchField, time } from './ui'

function detection(s: Scanner) {
  const raw = s.current_detection_on_mitnc
  if (
    /false.positive|misclassif|^mit\b|detected as mit\b/i.test(s.severity + ' ' + raw) ||
    /^MIT\b(?!NC)/.test(raw)
  )
    return 'MIT false positive'
  if (/noassertion/i.test(raw)) return 'NOASSERTION'
  if (
    /false.negative|unknown|unrecogni[sz]ed|not detect|no match|no license|missed|not identif|undetected|not recognized/i.test(
      s.severity + ' ' + raw,
    )
  )
    return 'Not identified'
  if (/^(ok|pass|recognized|correct|none|supported)$/.test(s.severity) || /^(?:LicenseRef-)?MITNC-1\.0$/.test(raw))
    return s.severity === 'supported' ? 'Supported' : 'Recognized'
  return 'Review required'
}
export const blind = (s: Scanner) => !/^(Recognized|Supported)$/.test(detection(s))
function patch(s: string) {
  if (/pr_opened/i.test(s)) return 'PR opened'
  if (/policy|note|upstream_only/i.test(s)) return 'Policy note'
  if (/tested|verified|validated/i.test(s) && !/untested|not_tested/i.test(s)) return 'Tested'
  if (/ready/i.test(s)) return 'Ready'
  return s?.replaceAll('_', ' ') || 'No patch'
}
export function Matrix({ audit }: { audit: Audit }) {
  const [open, set] = useState('')
  const [filter, setFilter] = useState('')
  const rows = audit.scanners.filter((s) => !filter || detection(s) === filter)
  return (
    <section id="scanners" className="panel" tabIndex={-1}>
      <div className="section-head">
        <h2>
          <FileTerminal />
          Scanner blindness matrix
        </h2>
        <Sample show={audit.sample} />
        <span className="meta">{time(audit.generated_at)}</span>
        <select
          aria-label="Filter scanner detection"
          className="ml-auto"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">All detections</option>
          {Array.from(new Set(audit.scanners.map(detection))).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </div>
      <div className="table-wrap">
        <table className="scanner-table">
          <thead>
            <tr>
              <th>Scanner / used by</th>
              <th>MITNC-1.0 detection</th>
              <th>Compliance risk</th>
              <th>Upstream patch</th>
              <th>CLI proof</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const d = detection(s),
                status = patch(s.patch_status),
                show = open === s.id
              return (
                <Fragment key={s.id}>
                  <tr className={show ? 'active' : ''}>
                    <td>
                      <b>
                        <External href={s.repo ? 'https://github.com/' + s.repo : ''}>{s.name}</External>
                      </b>
                      <small>{s.used_by.join(' · ') || 'No usage listed'}</small>
                    </td>
                    <td>
                      <span
                        className={
                          'badge ' + (d === 'MIT false positive' ? 'red' : blind(s) ? 'amber' : 'green')
                        }
                      >
                        {d}
                      </span>
                      {s.current_detection_on_mitnc !== d && (
                        <small>{s.current_detection_on_mitnc}</small>
                      )}
                    </td>
                    <td>{s.enterprise_risk}</td>
                    <td>
                      {/^https?:\/\//.test(s.pr_draft_path || '') ? (
                        <a
                          className="badge green"
                          href={s.pr_draft_path}
                          target="_blank"
                          rel="noreferrer"
                          title={s.pr_draft_path}
                        >
                          {status}
                        </a>
                      ) : (
                        <span
                          className={'badge ' + (/PR opened|Tested|Ready/.test(status) ? 'green' : 'neutral')}
                          title={s.patch_status}
                        >
                          {status}
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        className="link"
                        onClick={() => set(show ? '' : s.id)}
                        aria-expanded={show}
                        aria-label={'CLI proof for ' + s.name}
                      >
                        {show ? 'Hide' : 'View'}
                        <ChevronDown size={15} />
                      </button>
                    </td>
                  </tr>
                  {show && (
                    <tr className="proof">
                      <td colSpan={5}>
                        <div>
                          <b>
                            {s.name} / {s.tested_version}
                          </b>
                          <span>
                            Patch: {s.patch_status} · Policy fit: {s.upstream_policy_fit}
                          </span>
                        </div>
                        <pre>{s.raw_output_excerpt || 'No raw excerpt supplied.'}</pre>
                        <p>{s.test_proof}</p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty reset={() => setFilter('')} />}
    </section>
  )
}

function orgMatch(hits: unknown[], repo: string) {
  return hits.filter((h) =>
    typeof h === 'string'
      ? h === repo
      : h &&
        typeof h === 'object' &&
        (('repo' in h && h.repo === repo) || ('repository' in h && h.repository === repo)),
  ).length
}
function Drift({ active, reason }: { active: boolean; reason?: string }) {
  return active ? (
    <span className="badge red" title={reason}>
      Drift
    </span>
  ) : (
    <span className="muted">No flag</span>
  )
}
function reviewMIT(p: Package) {
  // Some linked registries describe a distinct artifact, not the repository code.
  return (
    !p.license_drift &&
    /^MIT(?: License)?$/i.test(p.declared_license?.trim() || '') &&
    /MITNC-1\.0/i.test(p.actual_license)
  )
}
export function Registry({ snapshot }: { snapshot: Snapshot }) {
  const [tab, setTab] = useState(0)
  const [q, search] = useState('')
  const [filter, setFilter] = useState('')
  const [drift, setDrift] = useState(false)
  const [family, setFamily] = useState('')
  const [sort, setSort] = useState('stars')
  const [page, setPage] = useState(0)
  const org = snapshot.anthropics_audit
  const size = 10
  function changeTab(i: number, onlyDrift = false) {
    setTab(i)
    search('')
    setFilter('')
    setFamily('')
    setDrift(onlyDrift)
    setSort(i === 1 ? 'downloads' : i === 2 ? 'dependencies' : 'stars')
    setPage(0)
  }
  useEffect(() => {
    const view = (e: Event) => {
      const target = (e as CustomEvent<string>).detail
      changeTab(target === 'org' ? 2 : target === 'packages' ? 1 : 0, target === 'drift')
    }
    window.addEventListener('registry-view', view)
    return () => window.removeEventListener('registry-view', view)
  }, [])
  const labels = ['Verified repos', 'Published packages & drift', 'anthropics/* org audit']
  const opts = [
    ['stars', 'forks', 'drift', 'name'],
    ['downloads', 'stars', 'drift', 'name'],
    ['dependencies', 'name'],
  ]
  const columns = [
    ['Repository', 'Language', 'Stars', 'Forks', 'GitHub detection', 'Manifest', 'Drift'],
    ['Package / registry', 'Source repository', 'Stars', 'DL / month', 'Registry license', 'Upstream HEAD', 'Drift'],
    [
      'Public repository',
      'Manifests checked',
      'Dependencies',
      'Direct hits',
      'Transitive hits',
      'Reported hits',
    ],
  ]
  const options = [
    ...new Set(
      tab === 0
        ? snapshot.repos.map((r) => r.language || 'Unknown')
        : snapshot.packages.map((p) => p.ecosystem),
    ),
  ].sort()
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase().trim())
  const repos =
    tab === 0
      ? snapshot.repos
          .filter(
            (r) =>
              match([r.full_name, r.mitnc_file, r.mitnc_version, r.license_id, r.manifest_license_declared, ...r.packages].join(' ')) &&
              (!family || (r.license_id || MITNC) === family) &&
              (!filter || (r.language || 'Unknown') === filter) &&
              (!drift || r.license_drift),
          )
          .sort((a, b) =>
            sort === 'name'
              ? a.full_name.localeCompare(b.full_name)
              : sort === 'forks'
                ? b.forks - a.forks
                : sort === 'drift'
                  ? Number(b.license_drift) - Number(a.license_drift) || b.stars - a.stars
                  : b.stars - a.stars,
          )
      : []
  const pkgs =
    tab === 1
      ? snapshot.packages
          .filter(
            (p) =>
              match([p.repo, p.name, p.actual_license, licenseLabel(p.actual_license)].join(' ')) &&
              (!filter || p.ecosystem === filter) &&
              (!family || p.actual_license === family) &&
              (!drift || p.license_drift),
          )
          .sort((a, b) =>
            sort === 'name'
              ? a.name.localeCompare(b.name)
              : sort === 'stars'
                ? b.stars - a.stars
                : sort === 'drift'
                  ? Number(b.license_drift) - Number(a.license_drift) || b.stars - a.stars
                  : (b.downloads_last_month || 0) - (a.downloads_last_month || 0),
          )
      : []
  const ledger =
    tab === 2
      ? org.manifest_summary
          .filter((r) => match([r.repo, ...r.manifests_checked].join(' ')))
          .sort((a, b) =>
            sort === 'name' ? a.repo.localeCompare(b.repo) : b.dependencies_count - a.dependencies_count,
          )
      : []
  const total = repos.length + pkgs.length + ledger.length
  const visible = <T,>(a: T[]) => a.slice(page * size, (page + 1) * size)
  const github = (name: string) => (snapshot.sample || !name ? '' : 'https://github.com/' + name)
  return (
    <section id="registry" className="panel" tabIndex={-1}>
      <div className="section-head">
        <h2>
          <Database />
          Registry &amp; license drift
        </h2>
        <Sample show={snapshot.sample} />
        <span className="meta ml-auto">{time(tab === 2 ? org.scanned_at : snapshot.generated_at)}</span>
      </div>
      <div className="tabs">
        {labels.map((l, i) => (
          <button key={l} aria-pressed={tab === i} onClick={() => changeTab(i)}>
            {l}
            <span>{fmt([snapshot.repos.length, snapshot.packages.length, org.repos_scanned][i])}</span>
          </button>
        ))}
      </div>
      <div className="toolbar">
        <SearchField
          value={q}
          onChange={(s) => {
            search(s)
            setPage(0)
          }}
          placeholder={tab === 1 ? 'Search packages or repositories' : 'Search repositories'}
        />
        {tab !== 2 && (
          <select
            aria-label={tab ? 'Registry ecosystem' : 'Language'}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setPage(0)
            }}
          >
            <option value="">{tab ? 'All ecosystems' : 'All languages'}</option>
            {options.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {tab !== 2 && <LicenseFilter value={family} change={(value) => { setFamily(value); setPage(0) }} />}
        <label className="sort">
          <SlidersHorizontal size={14} />
          <select
            aria-label="Sort registry"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value)
              setPage(0)
            }}
          >
            {opts[tab].map((s) => (
              <option key={s} value={s}>
                Sort: {s}
              </option>
            ))}
          </select>
        </label>
        {tab !== 2 && (
          <label className="check">
            <input
              type="checkbox"
              checked={drift}
              onChange={(e) => {
                setDrift(e.target.checked)
                setPage(0)
              }}
            />
            Drift only
          </label>
        )}
      </div>
      {tab === 2 && (
        <p className="hint">
          {org.methodology_note} {fmt(org.repos_scanned)} scanned · {fmt(org.direct_matches.length)}{' '}
          direct · {fmt(org.transitive_matches.length)} transitive.
        </p>
      )}
      {tab === 1 && (
        <>
          <div className="eco-summary">
            {Object.entries(snapshot.summary.ecosystems).map(([e, n]) => (
              <span key={e}>
                {e} <b>{fmt(n)}</b>
              </span>
            ))}
          </div>
          <p className="hint">
            {fmt(snapshot.packages.filter((p) => p.license_drift).length)} registry drift flags.{' '}
            {snapshot.packages.some(reviewMIT) &&
              'Amber MIT labels identify linked artifacts that may have a separate license. '}
            HEAD can differ from a shipped release. Review the next upgrade or git install before changing an SBOM.
          </p>
        </>
      )}
      {total ? (
        <div className="table-wrap">
          <table className="registry-table">
            <thead>
              <tr>
                {columns[tab].map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible(repos).map((r) => (
                <tr key={r.full_name}>
                  <td>
                    <b title={r.mitnc_file + ': ' + r.mitnc_version}>
                      <External href={r.url}>{r.full_name}</External>
                    </b>
                    <div><LicenseBadge id={r.license_id || MITNC} /></div>
                  </td>
                  <td>{r.language || 'Unknown'}</td>
                  <td>{fmt(r.stars)}</td>
                  <td>{fmt(r.forks)}</td>
                  <td>{r.github_detected_license || 'Not reported'}</td>
                  <td>
                    {r.manifest_license_declared || 'Not stated'}
                    <small>{r.manifest_file}</small>
                  </td>
                  <td>
                    <Drift active={r.license_drift} reason={r.drift_reason} />
                  </td>
                </tr>
              ))}
              {visible(pkgs).map((p, i) => (
                <tr key={i} className={p.license_drift ? 'flagged' : ''}>
                  <td>
                    <b>
                      <External href={p.registry_url}>{p.name}</External>
                    </b>
                    <small>
                      {p.ecosystem} / {p.version || 'unknown release'}
                    </small>
                  </td>
                  <td>
                    <External href={github(p.repo)}>{p.repo}</External>
                  </td>
                  <td>{fmt(p.stars)}</td>
                  <td>{fmt(p.downloads_last_month)}</td>
                  <td className={p.license_drift ? 'red' : ''}>
                    {reviewMIT(p) ? (
                      <span className="badge amber">{p.declared_license}</span>
                    ) : (
                      p.declared_license || 'Not stated'
                    )}
                  </td>
                  <td><LicenseBadge id={p.actual_license} /></td>
                  <td>
                    {reviewMIT(p) ? (
                      <span className="amber">Review scope</span>
                    ) : (
                      <Drift active={p.license_drift} />
                    )}
                  </td>
                </tr>
              ))}
              {visible(ledger).map((r) => (
                <tr key={r.repo}>
                  <td>
                    <External href={github(r.repo)}>{r.repo}</External>
                  </td>
                  <td>{r.manifests_checked.join(', ') || 'None reported'}</td>
                  <td>{fmt(r.dependencies_count)}</td>
                  <td>{fmt(orgMatch(org.direct_matches, r.repo))}</td>
                  <td>{fmt(orgMatch(org.transitive_matches, r.repo))}</td>
                  <td>
                    {r.mitnc_hits.length ? (
                      <details>
                        <summary>{r.mitnc_hits.length} matches</summary>
                        {JSON.stringify(r.mitnc_hits)}
                      </details>
                    ) : (
                      '0'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty reset={() => changeTab(tab)} />
      )}
      <div className="table-foot">
        <span>{fmt(total)} records</span>
        <Pager page={page} size={size} total={total} go={setPage} />
      </div>
    </section>
  )
}
