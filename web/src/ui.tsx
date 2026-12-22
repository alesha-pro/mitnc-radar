import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Search, SearchX } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { APACHE, VNAC, licenseIds, licenseLabel } from '../shared/schema'

const nums = new Intl.NumberFormat('en-US')
export function fmt(n?: number | null) {
  return n == null ? 'N/A' : nums.format(n)
}
export function time(t: string) {
  const d = new Date(t)
  if (!Number.isFinite(+d)) return 'Date unavailable'
  return (
    d.toLocaleString('en-GB', {
      timeZone: 'UTC',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }) + ' UTC'
  )
}
export function jump(id: string) {
  const el = document.getElementById(id)
  el?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
  el?.focus({ preventScroll: true })
}
export function External({ href, children }: { href?: string; children: ReactNode }) {
  return href && /^https:\/\//i.test(href) ? (
    <a className="external" href={href} target="_blank" rel="noreferrer">
      {children}
      <ExternalLink size={12} />
    </a>
  ) : (
    <span>{children}</span>
  )
}
export function Sample({ show }: { show?: boolean }) {
  return show ? <span className="badge amber">Sample data</span> : null
}
export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (s: string) => void
  placeholder: string
}) {
  return (
    <label className="search">
      <Search size={15} />
      <input
        type="search"
        autoComplete="off"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
export function Empty({ reset }: { reset: () => void }) {
  return (
    <div className="empty">
      <SearchX size={24} />
      No matching records.
      <button className="link" onClick={reset}>
        Reset filters
      </button>
    </div>
  )
}
export function Pager({
  page,
  size,
  total,
  go,
}: {
  page: number
  size: number
  total: number
  go: (page: number) => void
}) {
  return (
    <div className="pager flex items-center gap-2">
      <span>
        {fmt(Math.min(total, page * size + 1))}-{fmt(Math.min(total, (page + 1) * size))} of {fmt(total)}
      </span>
      <button
        className="icon"
        disabled={page === 0}
        aria-label="Previous page"
        title="Previous page"
        onClick={() => go(page - 1)}
      >
        <ChevronLeft />
      </button>
      <button
        className="icon"
        disabled={(page + 1) * size >= total}
        aria-label="Next page"
        title="Next page"
        onClick={() => go(page + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, set] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      set('Copied')
    } catch {
      set('Select and copy')
    }
    setTimeout(() => set(''), 3000)
  }
  return (
    <>
      <button className="btn" onClick={copy}>
        {state === 'Copied' ? <Check /> : <Copy />}
        {state || label}
      </button>
      {state === 'Select and copy' && (
        <textarea
          className="w-full"
          aria-label="Manual copy"
          autoFocus
          readOnly
          value={value}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  )
}
export function LicenseBadge({ id }: { id: string }) {
  const variant = id === APACHE ? ' apache' : id === VNAC ? ' vnac' : ''
  return <span className={'badge' + variant} title={id}>{licenseLabel(id)}</span>
}

export function LicenseFilter({ value, change }: { value: string; change: (s: string) => void }) {
  return (
    <select aria-label="Upstream license" value={value} onChange={(e) => change(e.target.value)}>
      <option value="">All licenses</option>
      {licenseIds.map((id) => <option key={id} value={id}>{licenseLabel(id)}</option>)}
    </select>
  )
}
