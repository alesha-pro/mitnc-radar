import { useEffect, useMemo, useRef, useState } from 'react'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from 'd3-force'
import { Crosshair, Maximize2, Minus, Network, Plus, X } from 'lucide-react'
import type { Graph, GraphNode, Snapshot } from '../shared/schema'
import { MITNC } from '../shared/schema'
import { Empty, External, fmt, LicenseFilter, Pager, Sample, SearchField, time } from './ui'

interface Point extends SimulationNodeDatum {
  id: string
  label: string
  eco: string
  data?: GraphNode
  r: number
  x: number
  y: number
  anchor: [number, number]
  text?: string
  tx?: number
  ty?: number
}
type Line = { source: Point; target: Point; group: boolean }
const ecos = ['npm', 'pypi', 'cargo', 'go', 'huggingface']
const pretty = (s: string) =>
  (
    ({ npm: 'npm', pypi: 'PyPI', cargo: 'Cargo', go: 'Go', huggingface: 'HF' }) as Record<string, string>
  )[s] || s
function layout(
  graph: Graph,
  search: string,
  eco: string,
  drift: boolean,
  page: number,
  w: number,
  h: number,
) {
  const query = search.toLowerCase().trim()
  const match = (n: GraphNode) => [n.label, n.repo, n.id].some((s) => s?.toLowerCase().includes(query))
  const byID = new Map(graph.nodes.map((n) => [n.id, n]))
  const neighbors = new Map<string, Set<string>>()
  for (const { source, target } of graph.edges) {
    for (const [a, b] of [
      [source, target],
      [target, source],
    ]) {
      if (!neighbors.has(a)) neighbors.set(a, new Set())
      neighbors.get(a)!.add(b)
    }
  }
  const eligible = graph.nodes
    .filter(
      (n) =>
        n.type === 'mitnc_package' &&
        (!eco || n.ecosystem === eco) &&
        (!drift || n.license_drift) &&
        (match(n) ||
          [...(neighbors.get(n.id) || [])].some((id) => byID.has(id) && match(byID.get(id)!))),
    )
    .sort(
      (a, b) =>
        Number(match(b)) - Number(match(a)) ||
        (neighbors.get(b.id)?.size || 0) - (neighbors.get(a.id)?.size || 0) ||
        b.stars - a.stars,
    )
  const size = w < 500 ? 14 : 32
  const slice = eligible.slice(page * size, page * size + size)
  const ids = new Set(slice.map((n) => n.id))
  const leaves = new Set<string>()
  for (const id of ids)
    for (const n of neighbors.get(id) || []) if (byID.get(n)?.type === 'dependent') leaves.add(n)
  const deps = [...leaves]
    .map((id) => byID.get(id)!)
    .sort((a, b) => Number(match(b)) - Number(match(a)))
    .slice(0, w < 500 ? 80 : 170)
  const groups = Array.from(new Set(slice.map((n) => n.ecosystem)))
  const points = new Map<string, Point>()
  const links: Line[] = []
  const cw = w / 2,
    ch = h / 2
  groups.forEach((ecosystem, i) => {
    const center = groups.length >= 4 && i === 0
    const angle =
      ((i + (groups.length >= 4 ? 0.5 : 0)) * Math.PI * 2) /
      (groups.length >= 4 ? groups.length - 1 : groups.length)
    const x = groups.length === 1 || center ? cw : cw + Math.cos(angle) * w * 0.33
    const y = groups.length === 1 || center ? ch : ch + Math.sin(angle) * h * 0.3
    const id = 'group:' + ecosystem
    points.set(id, { id, eco: ecosystem, label: pretty(ecosystem), x, y, anchor: [x, y], r: 10 })
  })
  const all = [...slice, ...deps]
  for (const [i, n] of all.entries()) {
    const hub = points.get('group:' + n.ecosystem)
    const a = i * 2.4 + 0.7
    const r = n.type === 'dependent' ? 3.8 : 7.5 + Math.min(5, Math.log10(Math.max(1, n.stars)))
    const [x, y] = hub?.anchor || [cw, ch]
    const p: Point = {
      id: n.id,
      eco: n.ecosystem,
      label: n.label,
      data: n,
      r,
      anchor: [x, y],
      x: x + Math.cos(a) * 50,
      y: y + Math.sin(a) * 50,
    }
    points.set(n.id, p)
    if (hub && n.type === 'mitnc_package') links.push({ source: p, target: hub, group: true })
  }
  for (const e of graph.edges) {
    const source = points.get(e.source),
      target = points.get(e.target)
    if (source && target) links.push({ source, target, group: false })
  }
  const nodes = [...points.values()]
  const sim = forceSimulation(nodes)
    .stop()
    .force('pullX', forceX<Point>((p) => p.anchor[0]).strength(0.105))
    .force('pullY', forceY<Point>((p) => p.anchor[1]).strength(0.16))
    .force(
      'charge',
      forceManyBody<Point>().strength((p) => (!p.data ? -130 : p.r > 5 ? -115 : -32)),
    )
    .force(
      'link',
      forceLink<Point, Line>(links)
        .distance((l) => (l.group ? 72 : 49))
        .strength((l) => (l.group ? 0.43 : 0.37)),
    )
    .force(
      'collision',
      forceCollide<Point>((p) => p.r + (p.data?.type === 'dependent' ? 3 : 12)).iterations(2),
    )
  sim.tick(106)
  // Fit the layout rather than pinning outlying nodes to the same edge.
  const xs = nodes.map((p) => p.x),
    ys = nodes.map((p) => p.y)
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys)
  const sx = Math.min(1.55, (w - 96) / (x1 - x0 || 1)),
    sy = Math.min(1.28, (h - 62) / (y1 - y0 || 1))
  for (const p of nodes) {
    p.x = cw + 9 + (p.x - (x0 + x1) / 2) * sx
    p.y = ch - 4 + (p.y - (y0 + y1) / 2) * sy
  }
  const boxes = nodes.map((p) => [p.x - p.r, p.y - p.r, p.x + p.r, p.y + p.r])
  boxes.push([0, h - 112, 48, h])
  for (const p of nodes) {
    if (p.data?.type === 'dependent' && !(query && match(p.data))) continue
    const text = p.label.length > 23 ? p.label.slice(0, 21) + '..' : p.label
    const width = text.length * 6.6 + 6
    for (const [x, y] of [
      [p.x - width / 2, p.y + p.r + 3],
      [p.x - width / 2, p.y - p.r - 19],
      [p.x + p.r + 4, p.y - 8],
      [p.x - p.r - width - 4, p.y - 8],
    ]) {
      const x1 = Math.min(w - width - 4, Math.max(x, 4))
      if (
        y < 3 ||
        y + 16 > h ||
        boxes.some(([l, t, r, b]) => x1 + width > l && x1 < r && y + 16 > t && y < b)
      )
        continue
      boxes.push([x1, y, x1 + width, y + 16])
      p.text = text
      p.tx = x1 + width / 2
      p.ty = y + 12
      break
    }
  }
  return {
    nodes,
    links,
    size,
    total: eligible.length,
    depCount: deps.length,
    hidden: leaves.size - deps.length,
  }
}

function Inspector({
  node,
  snapshot,
  graph,
  close,
}: {
  node: GraphNode
  snapshot: Snapshot
  graph: Graph
  close: () => void
}) {
  const pkg = snapshot.packages.find((p) => p.ecosystem === node.ecosystem && p.name === node.label)
  const repo = snapshot.repos.find((r) => r.full_name === (node.repo || pkg?.repo))
  const direct = graph.edges.filter((e) => e.target === node.id && e.relation === 'depends_on')
  const parents = graph.edges.filter((e) => e.source === node.id)
  const values = [
    ['Stars', fmt(node.stars)],
    ['Monthly downloads', fmt(node.downloads)],
    ['Manifest', repo?.manifest_license_declared || pkg?.declared_license || 'Not reported'],
    ...(pkg?.declared_license &&
    repo?.manifest_license_declared &&
    pkg.declared_license !== repo.manifest_license_declared
      ? [['Registry', pkg.declared_license]]
      : []),
    [
      'Upstream HEAD',
      pkg?.actual_license ||
        repo?.mitnc_version ||
        'Not verified',
    ],
    ['GitHub detection', repo?.github_detected_license || 'Not reported'],
    [
      'Direct dependents',
      pkg?.direct_dependents != null
        ? fmt(pkg.direct_dependents)
        : direct.length
          ? fmt(direct.length) + ' shown'
          : 'N/A',
    ],
    ['Transitive dependents', fmt(pkg?.transitive_dependents)],
  ]
  return (
    <aside
      className="inspector"
      aria-label="Node details"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <small>
            {node.ecosystem} /{' '}
            {node.type === 'dependent'
              ? 'Dependent'
              : node.ecosystem === 'github'
                ? 'Repository'
                : 'Indexed package'}
          </small>
          <h3>{node.label}</h3>
        </div>
        <button
          autoFocus
          className="icon"
          title="Close inspector"
          aria-label="Close inspector"
          onClick={close}
        >
          <X />
        </button>
      </div>
      {node.license_drift && <span className="badge red">License drift</span>}
      <div>
        <External href={node.url || repo?.url}>
          {node.repo || pkg?.repo || node.url || 'Repository unavailable'}
        </External>
      </div>
      {parents.map((e) => (
        <p key={e.target}>
          {e.relation === 'depends_on' ? 'Depends on' : 'Indirect dependency'}: {e.target}
        </p>
      ))}
      <dl>
        {values.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </aside>
  )
}

export function BlastGraph({ graph, snapshot }: { graph: Graph; snapshot: Snapshot }) {
  const [query, search] = useState(''),
    [eco, setEco] = useState(''),
    [family, setFamily] = useState(''),
    [drift, setDrift] = useState(false)
  const [selected, select] = useState<GraphNode>(),
    [page, setPage] = useState(0)
  const [width, setWidth] = useState(720)
  const wrap = useRef<HTMLDivElement>(null),
    layer = useRef<SVGGElement>(null)
  const pan = useRef({ x: 0, y: 0, k: 1 }),
    drag = useRef<{ x: number; y: number; px: number; py: number } | undefined>(undefined)
  const moved = useRef(false)
  const height = width < 500 ? 290 : 275
  function paint() {
    const { x, y, k } = pan.current
    layer.current?.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + k + ')')
  }
  function zoom(factor: number, x = width / 2, y = height / 2) {
    const p = pan.current
    const k = Math.min(5, Math.max(0.55, p.k * factor))
    pan.current = { k, x: x - ((x - p.x) * k) / p.k, y: y - ((y - p.y) * k) / p.k }
    paint()
  }
  function reset() {
    pan.current = { x: 0, y: 0, k: 1 }
    paint()
  }
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width))
      setPage(0)
    })
    observer.observe(wrap.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    reset()
    select(undefined)
  }, [query, eco, family, drift, page, width])
  const filtered = useMemo(() => {
    if (!family) return graph
    const repos = new Set(snapshot.repos.filter(r => (r.license_id || MITNC) === family).map(r => r.full_name))
    return { ...graph, nodes: graph.nodes.filter(n => n.type === 'dependent' || repos.has(n.repo)) }
  }, [graph, snapshot, family])
  const view = useMemo(
    () => layout(filtered, query, eco, drift, page, width, height),
    [filtered, query, eco, drift, page, width, height],
  )
  function clear() {
    search('')
    setEco('')
    setFamily('')
    setDrift(false)
    setPage(0)
  }
  const [hover, setHover] = useState('')
  return (
    <section id="graph" className="panel" tabIndex={-1}>
      <div className="section-head">
        <h2>
          <Network />
          Blast radius
        </h2>
        <Sample show={graph.sample} />
        <span className="meta ml-auto" title={time(graph.generated_at)}>
          {fmt(graph.nodes.length)} nodes / {fmt(graph.edges.length)} edges
        </span>
      </div>
      <div className="toolbar">
        <SearchField
          value={query}
          onChange={(v) => {
            search(v)
            setPage(0)
          }}
          placeholder="Search nodes"
        />
        <select
          aria-label="Ecosystem"
          value={eco}
          onChange={(e) => {
            setEco(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All ecosystems</option>
          {Array.from(new Set([...ecos, ...graph.nodes.map((n) => n.ecosystem)])).map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        <LicenseFilter value={family} change={(value) => { setFamily(value); setPage(0) }} />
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
      </div>
      <div ref={wrap} className="plot">
        {view.nodes.length ? (
          <svg
            role="group"
            aria-label="Interactive dependency graph"
            width="100%"
            height={height}
            viewBox={'0 0 ' + width + ' ' + height}
            onWheel={(e) => {
              if (!e.shiftKey) return
              const b = e.currentTarget.getBoundingClientRect()
              zoom(e.deltaY > 0 ? 0.9 : 1.1, e.clientX - b.left, e.clientY - b.top)
            }}
            onPointerDown={(e) => {
              moved.current = false
              drag.current = { x: e.clientX, y: e.clientY, px: pan.current.x, py: pan.current.y }
            }}
            onPointerMove={(e) => {
              const p = drag.current
              if (!p) return
              const x = e.clientX - p.x,
                y = e.clientY - p.y
              if (Math.abs(x) + Math.abs(y) < 4 && !moved.current) return
              moved.current = true
              e.currentTarget.setPointerCapture(e.pointerId)
              pan.current.x = p.px + x
              pan.current.y = p.py + y
              paint()
            }}
            onPointerUp={() => (drag.current = undefined)}
            onPointerCancel={() => (drag.current = undefined)}
            onPointerLeave={() => (drag.current = undefined)}
          >
            <g ref={layer}>
              {view.links.map(({ source: a, target: b, group }, i) => (
                <line
                  key={i}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={
                    (group ? 'group-edge' : 'edge') + ([a.id, b.id].includes(hover) ? ' highlight' : '')
                  }
                />
              ))}
              {view.nodes.map((p) => {
                const choose = () => {
                  if (p.data) select(p.data)
                  else {
                    setEco(eco === p.eco ? '' : p.eco)
                    setPage(0)
                  }
                }
                return (
                  <g
                    key={p.id}
                    className={
                      'node ' +
                      (!p.data
                        ? 'hub'
                        : p.data.license_drift
                          ? 'risk'
                          : p.data.type === 'dependent'
                            ? 'leaf'
                            : 'pkg')
                    }
                    role="button"
                    tabIndex={0}
                    aria-label={p.label}
                    onClick={() => {
                      if (!moved.current) choose()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        choose()
                      }
                    }}
                    onMouseEnter={() => setHover(p.id)}
                    onMouseLeave={() => setHover('')}
                  >
                    <title>
                      {p.label} / {p.eco}
                    </title>
                    <circle cx={p.x} cy={p.y} r={p.r + 5} className="halo" />
                    {p.data ? (
                      <circle cx={p.x} cy={p.y} r={p.r} className="point" />
                    ) : (
                      <rect
                        x={p.x - 6}
                        y={p.y - 6}
                        width={12}
                        height={12}
                        transform={'rotate(45 ' + p.x + ' ' + p.y + ')'}
                      />
                    )}
                    {p.text && (
                      <text x={p.tx} y={p.ty} textAnchor="middle">
                        {p.text}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          </svg>
        ) : (
          <Empty reset={clear} />
        )}
        {view.nodes.length > 0 && (
          <div className="zoom">
            <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.25)}>
              <Plus />
            </button>
            <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(0.8)}>
              <Minus />
            </button>
            <button aria-label="Fit graph" title="Fit graph" onClick={reset}>
              <Maximize2 />
            </button>
          </div>
        )}
        {selected && (
          <Inspector node={selected} graph={graph} snapshot={snapshot} close={() => select(undefined)} />
        )}
      </div>
      <div className="legend flex flex-wrap items-center">
        <span>
          <i className="key-pkg" />
          Indexed
        </span>
        <span>
          <i className="key-risk" />
          License drift
        </span>
        <span>
          <i className="key-leaf" />
          Dependent
        </span>
        <span title="Dashed lines show grouping, not dependencies">
          <i className="key-hub" />
          Ecosystem
        </span>
        <span className="ml-auto" title="Drag to pan. Shift + wheel to zoom.">
          <Crosshair size={13} />
          Select a node
        </span>
      </div>
      {(view.total > view.size || view.hidden > 0) && (
        <div className="graph-page">
          {view.hidden > 0 ? (
            <small>{view.depCount} dependents shown. Search to narrow.</small>
          ) : (
            <small>Packages &amp; repos</small>
          )}
          <Pager page={page} size={view.size} total={view.total} go={setPage} />
        </div>
      )}
    </section>
  )
}
