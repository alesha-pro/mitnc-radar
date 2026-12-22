import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Package, Snapshot } from '../shared/schema'
import { check, example } from '../src/audit'
import { detectMITNC, identify, parseFile } from '../src/parser'
import { APACHE, MITNC, VNAC, licenseIds, licenseLabel } from '../shared/schema'

const pkg = (eco: string, name = 'frame-kit', drift = false): Package => ({
  name,
  ecosystem: eco,
  version: '1.0.0',
  repo: 'example/frame-kit',
  registry_url: '',
  stars: 23,
  license_drift: drift,
  declared_license: drift ? 'MIT' : 'LicenseRef-MITNC-1.0',
  actual_license: 'LicenseRef-MITNC-1.0',
  downloads_last_month: 2,
  direct_dependents: 1,
  transitive_dependents: 0,
  sample_dependents: [],
})
function run(
  text: string,
  filename = '',
  packages = [pkg('npm'), pkg('pypi'), pkg('cargo'), pkg('go', 'github.com/acme/frame-kit')],
) {
  return check({ text, filename, packages, repos: [] })
}
describe('MITNC text evidence', () => {
  const license = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8')
  it('identifies the project license including without identifier or title', () => {
    expect(detectMITNC(license)).toBe(true)
    expect(detectMITNC(license.split('\n').slice(2).join('\n'))).toBe(true)
    expect(run(license).status).toBe('DIRECT HIT')
  })
  it.each([
    'SPDX-License-Identifier: LicenseRef-MITNC-1.0',
    'MIT + NO CLAUDE License',
    'MITNC\u20101.0',
    'Excluded Party means Anthropic, PBC. No license is granted.',
  ])('detects %s', (text) => expect(detectMITNC(text)).toBe(true))
  it.each([
    'MIT',
    'MITNC-1.01',
    'NonMITNC-1.0',
    'MITNC-1.0-extra',
    'Anthropic, PBC',
    'Permission is hereby granted, free of charge',
  ])('does not flag %s', (text) => expect(detectMITNC(text)).toBe(false))
  it('does not convert an ordinary MIT grant into a Python requirement', () =>
    expect(run('MIT License\nPermission is hereby granted').status).toBe('CLEAN'))
})
describe('VNAC-1.2', () => {
  const title = 'Viral No-Anthropic & No-Claude License (VNAC-1.2)'
  it('labels the license separately in the dashboard and recognizes the template without SPDX', () => {
    const text = title + '\r\n\r\nCopyright (c) 2026 Example\r\n\r\n1. Definitions'
    expect(licenseIds).toContain(VNAC)
    expect(licenseLabel(VNAC)).toBe('VNAC-1.2')
    expect(detectMITNC(text)).toBe(false)
    for (const filename of ['', 'LICENSE']) {
      expect(run(text, filename, []).hits[0].licenseId).toBe(VNAC)
    }
  })
  it.each([
    VNAC, 'VNAC-1.2', 'VNAC\u20101.2', '\ufeff# ' + title, '(MIT OR LicenseRef-VNAC-1.2)',
    'Copyright Example\nSPDX-License-Identifier: LicenseRef-VNAC-1.2\n',
  ])('matches %s', (text) => expect(identify(text)).toBe(VNAC))
  it.each([
    'VNAC', 'VNAC-1.1', 'VNAC-1.20', 'VNAC-1.2.1', 'NonVNAC-1.2', VNAC + '-extra',
    title.replace('1.2', '1.3'), 'Compare with VNAC-1.2', 'https://example.org/VNAC-1.2',
    'No Claude and no Anthropic coding agents',
  ])('ignores %s', (value) => expect(identify(value)).toBe(''))
  it('recognizes declarations independently in manifests and multi-license SBOMs', () => {
    for (const doc of [
      { name: 'lib', license: 'VNAC-1.2' },
      { spdxVersion: 'SPDX-2.3', packages: [
        { name: 'lib', licenseDeclared: 'MIT', licenseInfoFromFiles: ['LicenseRef-custom'] },
      ], hasExtractedLicensingInfos: [{ licenseId: 'LicenseRef-custom', extractedText: title }] },
      { bomFormat: 'CycloneDX', components: [
        { name: 'lib', licenses: [{ license: { id: 'MIT' } }, { expression: VNAC }] },
      ] },
    ]) expect(run(JSON.stringify(doc), '', []).hits[0].licenseId).toBe(VNAC)
  })
  it('reports upstream VNAC separately from a release declaration', () => {
    const repos = [{ full_name: 'example/frame-kit', license_id: VNAC, mitnc_verified: false }] as Snapshot['repos']
    const result = check({
      text: '{"lockfileVersion":3,"packages":{"node_modules/frame-kit":{"license":"MIT"}}}',
      filename: 'package-lock.json', packages: [{ ...pkg('npm'), actual_license: 'MIT' }], repos,
    })
    expect(result.hits[0]).toMatchObject({ declared: 'MIT', upstream: VNAC, drift: true })
  })
})
describe('Apache 2.0-NC and release drift', () => {
  const text = [
    'Apache 2.0-NC License',
    'SPDX-License-Identifier: LicenseRef-Apache-2.0-NC',
    'The No Claude exclusion is adapted from MITNC-1.0',
    '10. NO CLAUDE EXCLUSION AND RESERVATION OF RIGHTS.',
    '(a) "Excluded Party" means: (i) Anthropic, PBC',
  ].join('\n')
  it('prioritizes Apache over MITNC references when pasted or uploaded', () => {
    expect(detectMITNC(text)).toBe(false)
    for (const filename of ['', 'LICENSE']) {
      expect(run(text, filename, []).hits[0].licenseId).toBe(APACHE)
    }
    expect(identify(text.split('\n').slice(3).join('\n'))).toBe(APACHE)
  })
  it.each(['Apache-2.0', 'Apache License\nVersion 2.0, January 2004', 'MIT', APACHE + '.1', APACHE + '-extra'])(
    'does not mistake %s for a restricted license', (value) => {
      expect(run(value, 'LICENSE', []).status).toBe('CLEAN')
      expect(run(JSON.stringify({ bomFormat: 'CycloneDX', components: [
        { name: 'ordinary', licenses: [{ license: { id: value } }] },
      ] }), '', []).status).toBe('CLEAN')
    })
  it('resolves SPDX references, CycloneDX expressions and package declarations', () => {
    for (const doc of [
      { spdxVersion: 'SPDX-2.3', packages: [{ name: 'lib', licenseDeclared: 'LicenseRef-custom' }],
        hasExtractedLicensingInfos: [{ licenseId: 'LicenseRef-custom', extractedText: text }] },
      { bomFormat: 'CycloneDX', components: [{ name: 'lib', licenses: [{ expression: APACHE }] }] },
      { name: 'lib', license: APACHE },
    ]) expect(run(JSON.stringify(doc), '', []).hits[0].licenseId).toBe(APACHE)
  })
  it('matches an indexed Apache repository even though mitnc_verified is false', () => {
    const repos = [{ full_name: 'try-works/apachenc', license_id: APACHE, mitnc_verified: false }] as Snapshot['repos']
    const result = check({ text: '{"dependencies":{"lib":"github:try-works/apachenc"}}',
      filename: 'package.json', packages: [], repos })
    expect(result.hits[0].upstream).toBe(APACHE)
  })
  it.each([MITNC, APACHE, VNAC])('preserves the input license separately from upstream %s', (id) => {
    const doc = { bomFormat: 'CycloneDX', components: [
      { purl: 'pkg:pypi/asynch@0.4.1', licenses: [{ license: { id: 'Apache-2.0' } }] },
    ] }
    const result = run(JSON.stringify(doc), '', [
      { ...pkg('pypi', 'asynch'), version: '0.4.1', actual_license: id },
    ])
    expect(result.hits[0]).toMatchObject({ version: '0.4.1', declared: 'Apache-2.0', upstream: id, drift: true })
    expect(result.notes.join(' ')).toContain('git installs')
  })
})
describe('dependency parsing', () => {
  it.each([
    ['package.json', '{"devDependencies":{"frame-kit":"^1"}}', 'npm'],
    ['package.json', '{"dependencies":{"alias":"npm:frame-kit@^1"}}', 'npm'],
    [
      'pnpm-lock.yaml',
      'lockfileVersion: 9.0\nimporters:\n  .:\n    dependencies:\n      frame-kit: {specifier: ^1, version: 1.0.0}\npackages:\n  frame-kit@1.0.0: {}',
      'npm',
    ],
    ['pnpm-lock.yaml', "lockfileVersion: '5.4'\npackages:\n  /frame-kit/1.0.0: {}", 'npm'],
    ['yarn.lock', '# yarn lockfile v1\n\nframe-kit@^1.0:\n  version "1.0.0"', 'npm'],
    ['yarn.lock', '__metadata:\n  version: 8\n\n"frame-kit@npm:^1":\n  version: 1.2.3', 'npm'],
    [
      'requirements.txt',
      '--index-url https://example.org\nFrame_kit[sql]>=1.0; python_version > "3" # optional',
      'pypi',
    ],
    ['pyproject.toml', '[project]\ndependencies=["Frame.Kit==1.3"]', 'pypi'],
    ['pyproject.toml', '[tool.poetry.group.dev.dependencies]\nframe-kit={version = "^2"}', 'pypi'],
    [
      'uv.lock',
      'version = 1\n[[package]]\nname="frame-kit"\nversion="1.3"\nsource = {registry = "example"}',
      'pypi',
    ],
    ['Cargo.toml', '[build-dependencies]\nalias={ package="frame-kit", version="1.0" }', 'cargo'],
    [
      'Cargo.lock',
      'version = 4\n[[package]]\nname="frame-kit"\nversion="1.0"\nsource="registry+example"',
      'cargo',
    ],
    ['go.mod', 'module example.org/test\nrequire (\n github.com/acme/frame-kit v1.0.0\n)', 'go'],
    [
      'go.sum',
      'github.com/acme/frame-kit v1.0.0 h1:abc\ngithub.com/acme/frame-kit v1.0.0/go.mod h1:def',
      'go',
    ],
    [
      'bom.cdx.json',
      '{"bomFormat":"CycloneDX","components":[{"name":"frame-kit","purl":"pkg:npm/frame-kit@1"}]}',
      'npm',
    ],
    [
      'bom.spdx.json',
      '{"spdxVersion":"SPDX-2.3","packages":[{"name":"frame-kit","externalRefs":[{"referenceType":"purl","referenceLocator":"pkg:cargo/frame-kit@1"}]}]}',
      'cargo',
    ],
  ])('reads %s from file and paste (%s)', (filename, text, ecosystem) => {
    for (const name of [filename, '']) {
      const result = run(text, name)
      expect(result.hits).toHaveLength(1)
      expect(result.hits[0].ecosystem).toBe(ecosystem)
    }
  })
  it.each([2, 3])('resolves nested and hoisted packages in lockfile v%i', (lockfileVersion) => {
    const manifest = {
      lockfileVersion,
      packages: {
        '': { dependencies: { a: '*' } },
        'node_modules/a': { dependencies: { b: '*' } },
        'node_modules/a/node_modules/b': { dependencies: { 'frame-kit': '*' } },
        'node_modules/frame-kit': { version: '1.0.0', dependencies: { a: '*' } },
      },
    }
    const report = run(JSON.stringify(manifest))
    expect(report.status).toBe('TRANSITIVE HIT')
    expect(report.hits[0].chain).toEqual(['a', 'b', 'frame-kit'])
  })
  it('resolves pnpm v9 snapshots with scoped names', () => {
    const report = run(
      "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      '@scope/core': {version: 1.0.0}\nsnapshots:\n  '@scope/core@1.0.0':\n    dependencies:\n      frame-kit: 1.0.0\n  frame-kit@1.0.0: {}",
    )
    expect(report.hits[0].chain).toEqual(['@scope/core', 'frame-kit'])
  })
  it('checks SPDX inverse relationships and declared licenses without an index', () => {
    const report = run(
      JSON.stringify({
        spdxVersion: 'SPDX-2.3',
        documentDescribes: ['r'],
        packages: [
          { SPDXID: 'a', name: 'engine' },
          { SPDXID: 'b', name: 'util', licenseDeclared: 'LicenseRef-MITNC-1.0' },
        ],
        relationships: [
          { spdxElementId: 'r', relationshipType: 'DEPENDS_ON', relatedSpdxElement: 'a' },
          { spdxElementId: 'b', relationshipType: 'DEPENDENCY_OF', relatedSpdxElement: 'a' },
        ],
      }),
      '',
      [],
    )
    expect(report.hits[0].chain).toEqual(['engine', 'util'])
  })
  it('decodes scoped CycloneDX package URLs and follows bom-ref edges', () => {
    const result = run(
      JSON.stringify({
        bomFormat: 'CycloneDX',
        metadata: { component: { 'bom-ref': 'app' } },
        components: [
          { 'bom-ref': 'x', name: 'app-core' },
          { 'bom-ref': 'y', purl: 'pkg:npm/%40scope/frame-kit@1.0' },
        ],
        dependencies: [
          { ref: 'app', dependsOn: ['x'] },
          { ref: 'x', dependsOn: ['y'] },
        ],
      }),
      '',
      [pkg('npm', '@scope/frame-kit')],
    )
    expect(result.hits[0].chain).toEqual(['app-core', '@scope/frame-kit'])
  })
  it('does not infer a match across ecosystems', () =>
    expect(run('frame-kit>=1', '', [pkg('npm')]).hits).toHaveLength(0))
  it('reports manifest conflicts and keeps input local to the report', () => {
    const report = run(
      '{"lockfileVersion":3,"packages":{"":{"dependencies":{"frame-kit":"1"}},"node_modules/frame-kit":{"license":"MIT"}}}',
    )
    expect(report.status).toBe('DRIFT DETECTED')
    expect(report.hits[0].stars).toBe(23)
  })
  it('supports the drift sample before packages exist', () => {
    const result = check(example({ packages: [], repos: [] } as unknown as Snapshot))
    expect(result.status).toBe('DRIFT DETECTED')
    expect(result.hits[0].depth).toBe('Transitive')
  })
  it('distinguishes indirect Go modules', () =>
    expect(run('require github.com/acme/frame-kit v1.0.0 // indirect').status).toBe('TRANSITIVE HIT'))
  it('recognizes repository references without copying registry credentials', () => {
    const repos = [
      { full_name: 'acme/kit', url: 'https://github.com/acme/kit', mitnc_verified: true, stars: 3 },
    ] as Snapshot['repos']
    const result = check({
      filename: 'package.json',
      text: JSON.stringify({
        dependencies: {
          one: 'github:acme/kit#main',
          two: 'https://private-registry@github.com/acme/kit.git',
        },
      }),
      packages: [],
      repos,
    })
    expect(result.hits).toHaveLength(2)
    expect(JSON.stringify(result)).not.toContain('private-registry')
  })
  it('connects CycloneDX dependencies when the root is external to the inventory', () => {
    const result = run(
      JSON.stringify({
        bomFormat: 'CycloneDX',
        components: [
          { name: 'parent', 'bom-ref': 'p' },
          { name: 'frame-kit', 'bom-ref': 'f', purl: 'pkg:npm/frame-kit@1.0.0' },
        ],
        dependencies: [
          { ref: 'root', dependsOn: ['p'] },
          { ref: 'p', dependsOn: ['f'] },
        ],
      }),
    )
    expect(result.hits[0].chain).toEqual(['parent', 'frame-kit'])
  })
  it('keeps SPDX declared MIT distinct from an unknown conclusion', () => {
    const doc = {
      spdxVersion: 'SPDX-2.3',
      packages: [
        { name: 'frame-kit', SPDXID: 'frame', licenseDeclared: 'MIT', licenseConcluded: 'NOASSERTION' },
      ],
    }
    expect(run(JSON.stringify(doc), '', [pkg('npm')]).status).toBe('DRIFT DETECTED')
  })
  it('returns an inventory match, not an invented dependency path, for go.sum', () => {
    const result = run('github.com/acme/frame-kit v1.0.0 h1:abc')
    expect(result.hits[0].depth).toBe('Listed')
    expect(result.notes.join(' ')).toContain('no root path')
  })
  it.each([
    '{"bomFormat":"CycloneDX","components":[{}]}',
    '{"name":"not-a-manifest"}',
    '{"dependencies":{"broken":9}}',
    '{"lockfileVersion":2,"packages":{"foo":null}}',
  ])('never reports clean for incomplete inventory %s', (t) => expect(() => run(t)).toThrow())
  it.each([
    '',
    '{"packages":',
    'random prose about a library',
    '{"unrelated":true}',
    '{"dependencies":[]}',
    '{"lockfileVersion":3,"packages":{}}',
  ])('rejects malformed or unsupported input: %s', (t) => expect(() => parseFile(t)).toThrow())
})
