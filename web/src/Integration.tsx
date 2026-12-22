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
      - run: npx --yes mitnc-audit@1.1.0 . --fail-on high --sarif-out mitnc.sarif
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
    'Keep release licenses intact on upstream alerts. Only confirmed input evidence warrants a LicenseRef correction.',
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
          <h3>Independent use and redistribution</h3>
          <p>
            A release may ship MIT or Apache-2.0 while upstream now uses MITNC-1.0, Apache 2.0-NC or VNAC-1.2.
            Review the next upgrade or git install separately.
          </p>
          <p>
            Under MITNC-1.0 §2(c) and Apache 2.0-NC §10(c), independent developers may use their chosen
            tools, including Claude, for their own non-Anthropic purposes. This does not grant
            Anthropic, PBC or its affiliates rights to
            retain, train on or otherwise use the work. For redistribution, check MITNC Sections 1 and 2
            or Apache 2.0-NC Sections 4 and 10, including applicable NOTICE requirements.
          </p>
          <p>
            VNAC-1.2 Sections 3–5 prohibit sending covered material to Claude or Anthropic coding
            agents, even for independent or private use. This includes Claude Code running a different
            model. Review restrictions on supplying Anthropic and the requirement to license a covered
            combined program as a whole under VNAC-1.2 when distributing it.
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
