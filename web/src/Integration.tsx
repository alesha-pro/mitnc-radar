import { CodeXml, Scale } from 'lucide-react'
import { useState } from 'react'
import { CopyButton } from './ui'

export const workflow = `name: MITNC license audit
on: [push, pull_request]
permissions:
  contents: read
  security-events: write
  actions: read
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npx --yes mitnc-audit@1.0.0 . --fail-on high --sarif-out mitnc.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: always() && hashFiles('mitnc.sarif') != ''
        with:
          sarif_file: mitnc.sarif`
const commands = [
  [
    'CLI',
    'npx mitnc-audit',
    'Scan the current project. Supply --index snapshot.json to use a downloaded registry snapshot.',
  ],
  [
    'GitHub Actions',
    workflow,
    'Save as .github/workflows/mitnc.yml. Enable code scanning and allow security event uploads.',
  ],
  [
    'CycloneDX patch',
    'npx mitnc-audit --sbom bom.cdx.json --format cyclonedx --out reviewed.cdx.json',
    'Write a separate SBOM with LicenseRef-MITNC-1.0 expressions. Review the changes before signing or distributing it.',
  ],
]
export function Integration() {
  const [tab, set] = useState(0)
  const [, value, tip] = commands[tab]
  return (
    <section id="integration" className="panel" tabIndex={-1}>
      <div className="section-head">
        <h2>
          <CodeXml />
          CI integration
        </h2>
        <code>mitnc-audit</code>
      </div>
      <div className="tabs">
        {commands.map(([label], i) => (
          <button key={label} onClick={() => set(i)} aria-pressed={i === tab}>
            {label}
          </button>
        ))}
      </div>
      <div className="snippet">
        <pre>{value}</pre>
        <CopyButton value={value} key={tab} />
      </div>
      <p className="hint">{tip} Verify the package release before running these commands.</p>
      <div className="policy" id="policy" tabIndex={-1}>
        <Scale size={20} />
        <div>
          <h3>MITNC-1.0 Section 2(c): Independent users</h3>
          <p>
            The license responds to restrictions on public LLM pretraining research. A registry may say
            MIT while the repository uses LicenseRef-MITNC-1.0. Treating those grants as identical can
            hide a corporate exclusion from an SBOM review.
          </p>
          <p>
            Independent developers may use their chosen tools, including Claude, for their own
            non-Anthropic purposes. This does not grant Anthropic, PBC or its affiliates rights to
            retain, train on or otherwise use the work. Section 1 requires notices and the Section 2
            exclusion to travel with redistributed copies.
          </p>
          <p>
            Check the license shipped with each release. An indexed match is a review signal, not proof
            of a violation.
          </p>
        </div>
      </div>
    </section>
  )
}
