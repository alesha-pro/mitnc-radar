import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Boxes,
  ChevronDown,
  CircleAlert,
  CodeXml,
  Download,
  FolderGit2,
  GitFork,
  Menu,
  Radar,
  ScanLine,
  Star,
  X,
} from 'lucide-react'
import type { Feeds, Snapshot } from '../shared/schema'
import { fmt, jump, Sample, time } from './ui'
import { Checker } from './Checker'
import { BlastGraph } from './Graph'
import { Matrix, Registry, blind } from './Tables'
import { Integration } from './Integration'
import './style.css'

declare const __SAMPLE_FEEDS__: string[]

const nav = [
  ['overview', 'Overview'],
  ['checker', 'Checker'],
  ['scanners', 'Scanner audit'],
  ['graph', 'Blast radius'],
  ['registry', 'Registry'],
  ['integration', 'CI integration'],
]
function Header() {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState('overview')
  const visit = (id: string) => {
    setOpen(false)
    setActive(id)
    jump(id)
  }
  useEffect(() => {
    const update = () => {
      const at = (id: string) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity
      if (window.scrollY < 80) setActive('overview')
      else if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 5)
        setActive('integration')
      else if (at('registry') < 145) setActive('registry')
      else if (at('scanners') < 145) setActive('scanners')
      else if (at('checker') !== at('graph'))
        setActive(at('graph') < 145 ? 'graph' : at('checker') < 145 ? 'checker' : 'overview')
      else setActive((a) => (a === 'checker' ? 'checker' : 'graph'))
    }
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])
  return (
    <header>
      <div className="shell mast">
        <button className="brand" onClick={() => visit('overview')}>
          <Radar strokeWidth={2.2} />
          MITNC<span>Radar</span>
        </button>
        <nav className={open ? 'expanded' : ''}>
          {nav.map(([id, label]) => (
            <button
              key={id}
              aria-current={active === id ? 'location' : undefined}
              onClick={() => visit(id)}
            >
              {id === 'integration' && <CodeXml size={16} />}
              {label}
            </button>
          ))}
        </nav>
        <a
          className="header-link"
          download={__SAMPLE_FEEDS__.includes('snapshot') ? 'sample-snapshot.json' : 'snapshot.json'}
          href="/data/snapshot.json"
        >
          <Download size={15} />
          Snapshot JSON
        </a>
        <button
          className="menu"
          title="Navigation"
          aria-label="Navigation"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  )
}

function Overview({ snapshot, audit }: { snapshot: Snapshot; audit: Feeds['audit'] }) {
  const s = snapshot.summary
  const missed = audit.scanners.filter(blind).length
  const counts = Object.entries(s.ecosystems)
    .map(([k, n]) => k + ': ' + fmt(n))
    .join(' / ')
  const hits = s.anthropics_org_direct_hits + s.anthropics_org_transitive_hits
  const claims = snapshot.packages.filter(
    (p) => p.license_drift && /^MIT(?: License)?$/i.test(p.declared_license || ''),
  ).length
  const metrics = [
    {
      icon: FolderGit2,
      title: 'Verified repos',
      value: fmt(s.total_repos_indexed),
      sub: fmt(s.total_repos_github_estimate) + ' GitHub estimate',
      target: 'registry',
    },
    {
      icon: Star,
      title: 'Total stars',
      value: fmt(s.total_stars),
      sub: fmt(s.unique_owners) + ' unique ' + (s.unique_owners === 1 ? 'owner' : 'owners'),
      target: 'registry',
    },
    {
      icon: Boxes,
      title: 'Packages',
      value: fmt(s.published_packages_count),
      sub: fmt(s.total_monthly_downloads_estimate) + ' est. DL/mo',
      info: counts,
      target: 'packages',
    },
    {
      icon: CircleAlert,
      title: 'License drift',
      value: fmt(s.license_drift_count),
      sub: 'Repos / ' + fmt(claims) + ' MIT packages',
      info: 'Repositories with manifest drift / flagged registry packages declaring MIT',
      tone: 'red',
      target: 'drift',
    },
    {
      icon: ScanLine,
      title: 'Scanner misses',
      value: missed + ' / ' + audit.scanners.length,
      sub: audit.sample ? 'Sample results' : 'MITNC not identified',
      tone: 'amber',
      target: 'scanners',
    },
    {
      icon: GitFork,
      title: 'anthropics/*',
      value: fmt(s.anthropics_org_repos_scanned),
      sub: fmt(hits) + ' matches in org',
      target: 'org',
    },
  ]
  return (
    <div id="overview" tabIndex={-1}>
      <div className="hero flex justify-between items-center gap-4">
        <div>
          <h1>MITNC Supply-Chain Radar</h1>
          <div className="position">
            We audit corporate compliance, not models.{' '}
            <button className="link" onClick={() => jump('policy')}>
              Section 2(c) <ArrowUpRight size={13} />
            </button>
          </div>
        </div>
        <div className="updated">
          <div>
            <span className={snapshot.sample ? 'dot sample' : 'dot'} />
            {snapshot.sample ? 'Sample index' : 'Index updated'}
          </div>
          <time dateTime={snapshot.generated_at}>{time(snapshot.generated_at)}</time>
        </div>
      </div>
      <div className="metrics">
        {metrics.map(({ title, value, sub, tone, icon: Icon, target, info }) => (
          <button
            key={title}
            title={info || 'View ' + title}
            onClick={() => {
              if (['org', 'packages', 'registry', 'drift'].includes(target)) {
                window.dispatchEvent(new CustomEvent('registry-view', { detail: target }))
                jump('registry')
              } else jump(target)
            }}
          >
            <span className="metric-label">
              <Icon size={16} />
              {title}
            </span>
            <strong className={tone}>{value}</strong>
            <span className="metric-sub">{sub}</span>
          </button>
        ))}
      </div>
      <div className="shortcuts">
        <button onClick={() => jump('checker')}>
          Check a file <ArrowDown />
        </button>
        <button onClick={() => jump('scanners')}>
          Scanner matrix <ArrowDown />
        </button>
      </div>
    </div>
  )
}

function App() {
  const [data, setData] = useState<Feeds>()
  const [error, setError] = useState(false)
  const [showSources, setSources] = useState(false)
  useEffect(() => {
    async function read(name: string) {
      const res = await fetch('/data/' + name + '.json', { cache: 'no-cache' })
      if (!res.ok) throw new Error(name)
      return { ...(await res.json()), sample: __SAMPLE_FEEDS__.includes(name) }
    }
    Promise.all([read('snapshot'), read('supply-chain-graph'), read('scanner-audit')])
      .then(([snapshot, graph, audit]) => {
        if (
          !snapshot.summary ||
          !Array.isArray(snapshot.packages) ||
          !Array.isArray(graph.nodes) ||
          !Array.isArray(audit.scanners)
        )
          throw new Error()
        setData({ snapshot, graph, audit })
      })
      .catch(() => setError(true))
  }, [])
  if (!data)
    return (
      <main className="shell loading" role="status">
        <Radar size={32} />
        {error ? (
          <>
            Could not load the index files.
            <button className="btn" onClick={() => location.reload()}>
              Retry
            </button>
          </>
        ) : (
          'Reading index files...'
        )}
      </main>
    )
  const { snapshot, graph, audit } = data
  return (
    <>
      <Header />
      <main className="shell">
        <Overview snapshot={snapshot} audit={audit} />
        <div className="workspace">
          <BlastGraph graph={graph} snapshot={snapshot} />
          <Checker snapshot={snapshot} />
        </div>
        <Matrix audit={audit} />
        <Registry snapshot={snapshot} />
        <Integration />
        <footer>
          <div className="flex items-center justify-between gap-3">
            <span>MITNC Supply-Chain Radar</span>
            <button
              className="link"
              onClick={() => setSources(!showSources)}
              aria-expanded={showSources}
            >
              <BookOpen size={14} />
              Data files <ChevronDown size={14} />
            </button>
          </div>
          {showSources &&
            Object.entries({ snapshot, 'supply-chain-graph': graph, 'scanner-audit': audit }).map(
              ([name, feed]) => (
                <div key={name} className="flex gap-3 flex-wrap mt-3">
                  <a download href={'/data/' + name + '.json'}>
                    {name}.json
                  </a>
                  {time(feed.generated_at)}
                  <Sample show={feed.sample} />
                </div>
              ),
            )}
        </footer>
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
