import {
  ArrowRight,
  ChevronDown,
  ClipboardPaste,
  Download,
  FileCode2,
  FileUp,
  FlaskConical,
  LockKeyhole,
  RotateCcw,
  ScanLine,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../shared/schema'
import { example, type CheckInput, type Report } from './audit'
import CheckWorker from './check.worker?worker&inline'
import { workflow } from './Integration'
import { CopyButton, External, fmt, LicenseBadge, Pager, Sample, time } from './ui'
import { licenseLabel } from '../shared/schema'

function brief(report: Report, snapshot: Snapshot) {
  const escape = (s: string) => s.replace(/[\r\n]/g, ' ').replace(/[\\<>\[\]*_~|#\x60]/g, '\\$&')
  const md = [
    '# MITNC-1.0, Apache 2.0-NC and VNAC-1.2 compliance brief',
    '',
    report.demo || snapshot.sample
      ? 'Sample data only. Not evidence of actual exposure.'
      : 'Index: ' + time(snapshot.generated_at),
    '',
    'Checked: ' + new Date().toISOString(),
    '',
    'Result: ' + report.status,
    '',
    report.format + ' | ' + report.count + ' entries | ' + report.hits.length + ' matches',
    '',
    ...report.hits.flatMap((h) => [
      '## ' + escape(h.name) + ' (' + escape(h.ecosystem) + ')',
      '',
      '- ' + h.depth + ': ' + h.chain.map(escape).join(' > '),
      '- Input version: ' + escape(h.version || 'Unknown'),
      '- Evidence: ' +
        h.evidence +
        (h.repo
          ? ' / ' + escape(h.repo) + ' / indexed release ' + escape(h.indexedVersion || 'unknown')
          : ''),
      '- Declared: ' +
        escape(h.declared) +
        '; evidence: ' + h.licenseId + (h.upstream ? '; upstream HEAD: ' + h.upstream : '') +
        (h.drift ? ' (license drift)' : ''),
      ...(h.url && /^https:\/\//.test(h.url) ? ['- Repository: ' + escape(h.url)] : []),
      '',
    ]),
    '## Review steps',
    '',
    '1. Verify LICENSE and notices in the exact artifact. An index match alone does not prove release coverage.',
    '2. For MITNC-1.0 (Sections 1 and 2) or Apache 2.0-NC (Sections 4 and 10), check notices, redistribution and the Anthropic exclusion. Review independent use under Sections 2(c) and 10(c), respectively.',
    '3. For VNAC-1.2 (Sections 3–5), check the Anthropic exclusion and distribution terms for combined programs. Even independent users may not have Claude or Anthropic coding agents process covered material.',
    '',
    ...report.notes,
    '',
    'No match is not a compliance guarantee. This technical brief is not legal advice.',
  ]
  const url = URL.createObjectURL(new Blob([md.join('\n')], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'mitnc-compliance-brief.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function Results({
  report,
  snapshot,
  clear,
}: {
  report: Report
  snapshot: Snapshot
  clear: () => void
}) {
  const [page, setPage] = useState(0)
  return (
    <div className="results">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <span className={'badge ' + (report.hits.length ? 'red' : 'green')}>{report.status}</span>
        <button className="link" onClick={clear}>
          <RotateCcw size={13} /> New check
        </button>
      </div>
      <p>
        {report.demo ? 'Sample enterprise lockfile / ' : ''}
        {report.format} · {fmt(report.count)} {report.count === 1 ? 'entry' : 'entries'} ·{' '}
        {fmt(report.hits.length)} {report.hits.length === 1 ? 'match' : 'matches'}
      </p>
      {(report.demo || snapshot.sample) && (
        <p className="amber">Sample results only. Not a live compliance assessment.</p>
      )}
      {report.hits.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Dependency path</th>
                <th>License evidence</th>
              </tr>
            </thead>
            <tbody>
              {report.hits.slice(page * 4, page * 4 + 4).map((h, i) => (
                <tr key={i}>
                  <td>
                    <b>
                      {h.depth} · {h.ecosystem}
                    </b>
                    <div className="path">
                      {h.chain.map((p, j) => (
                        <span key={j}>
                          {j > 0 && <ArrowRight size={13} />}
                          {p}
                        </span>
                      ))}
                    </div>
                    {h.version && <code>{h.version}</code>}
                    {h.repo && (
                      <div>
                        <External href={h.url}>{h.repo}</External> · {fmt(h.stars)} stars
                      </div>
                    )}
                  </td>
                  <td>
                    <LicenseBadge id={h.licenseId} /> {h.evidence}
                    <br />
                    {h.indexedVersion && <small>Index: {h.indexedVersion}</small>}
                    {h.drift && <b className="red block">Drift: {h.declared} vs HEAD {licenseLabel(h.upstream || h.licenseId)}</b>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.hits.length > 4 && (
            <Pager total={report.hits.length} size={4} page={page} go={setPage} />
          )}
        </div>
      ) : (
        <p>
          No MITNC-1.0, Apache 2.0-NC or VNAC-1.2 match in this input. This does not certify compliance.
        </p>
      )}
      {report.notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
      <div className="flex flex-wrap gap-2">
        <button className="btn solid" onClick={() => brief(report, snapshot)}>
          <Download />
          Download legal compliance brief (.md)
        </button>
        <CopyButton label="Copy GitHub Action YAML" value={workflow} />
      </div>
    </div>
  )
}

export function Checker({ snapshot }: { snapshot: Snapshot }) {
  const file = useRef<HTMLInputElement>(null)
  const [paste, setPaste] = useState(false)
  const [input, setInput] = useState('')
  const [hover, setHover] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<Report>()
  const [busy, setBusy] = useState(false)
  const [formats, setFormats] = useState(false)
  const worker = useRef<Worker | null>(null)
  const limit = 20 * 1024 * 1024
  useEffect(() => () => worker.current?.terminate(), [])
  function submit(data: CheckInput) {
    setError('')
    if (data.text.length > limit) {
      setError('Choose a text file smaller than 20 MB.')
      return
    }
    setBusy(true)
    const w = new CheckWorker()
    worker.current = w
    const finish = (err = '', result?: Report) => {
      clearTimeout(timer)
      w.terminate()
      setBusy(false)
      setReport(result)
      setError(err)
      if (result) {
        setInput('')
        setPaste(false)
      }
    }
    const timer = window.setTimeout(() => finish('Check timed out. Try a smaller file.'), 20000)
    w.onmessage = ({ data }) => finish(data.error, data.report)
    w.onerror = () => finish('Could not start the local checker. Reload the page and try again.')
    w.postMessage(data)
  }
  function check(text: string, filename = '') {
    submit({
      text,
      filename,
      packages: snapshot.packages,
      repos: snapshot.repos,
      sample: snapshot.sample,
    })
  }
  async function load(f?: File) {
    setHover(false)
    if (!f || busy) return
    if (f.size > limit) {
      setError('Choose a text file smaller than 20 MB.')
      return
    }
    setBusy(true)
    try {
      check(await f.text(), f.name)
    } catch {
      setBusy(false)
      setError('File could not be read. Try pasting its contents.')
    }
  }
  return (
    <section id="checker" className="panel" tabIndex={-1}>
      <div className="section-head">
        <h2>
          <ScanLine />
          Lockfile &amp; SBOM checker
        </h2>
        <Sample show={snapshot.sample} />
      </div>
      <div className="check-body">
        <div className="local">
          <LockKeyhole size={14} />
          100% local in your browser - nothing leaves your machine
        </div>
        <div aria-live="polite">
          {busy && <p className="loading">Checking locally...</p>}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
        {!busy &&
          (report ? (
            <Results report={report} snapshot={snapshot} clear={() => setReport(undefined)} />
          ) : (
            <>
              <input
                ref={file}
                type="file"
                aria-label="Choose a dependency file"
                className="hidden"
                onChange={(e) => {
                  load(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              {paste ? (
                <div className="paste">
                  <textarea
                    aria-label="Paste file contents"
                    placeholder="Paste a manifest, lockfile, SBOM or license..."
                    autoFocus
                    spellCheck={false}
                    autoComplete="off"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <button className="btn solid" disabled={!input.trim()} onClick={() => check(input)}>
                      <ScanLine />
                      Check text
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        setPaste(false)
                        setInput('')
                        setError('')
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={'drop' + (hover ? ' hover' : '')}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setHover(true)
                  }}
                  onDragLeave={() => setHover(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    load(e.dataTransfer.files[0])
                  }}
                >
                  <FileUp size={32} strokeWidth={1.6} />
                  <h3>Drop a file here</h3>
                  <p>Lockfile, manifest, SBOM or LICENSE · 20 MB max</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button className="btn solid" onClick={() => file.current?.click()}>
                      <FileCode2 />
                      Choose file
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        setPaste(true)
                        setError('')
                      }}
                    >
                      <ClipboardPaste />
                      Paste text
                    </button>
                  </div>
                </div>
              )}
              <button className="sample-btn" onClick={() => submit(example(snapshot))}>
                <FlaskConical size={16} />
                Load sample enterprise lockfile (with drift)
                <ArrowRight size={16} />
              </button>
              <button className="formats" aria-expanded={formats} onClick={() => setFormats(!formats)}>
                Supported files <ChevronDown size={14} />
              </button>
              {formats && (
                <p className="format-list">
                  package.json, package-lock.json v2/v3, pnpm-lock.yaml, yarn.lock, requirements.txt,
                  pyproject.toml, uv.lock, Cargo.toml, Cargo.lock, go.mod, go.sum, CycloneDX (.cdx.json),
                  SPDX (.spdx.json) and raw LICENSE text.
                </p>
              )}
            </>
          ))}
      </div>
    </section>
  )
}
