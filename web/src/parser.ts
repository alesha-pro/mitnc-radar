import { parse as yaml } from 'yaml'
import { parse as toml } from 'smol-toml'
import { APACHE, MITNC, VNAC } from '../shared/schema'

// The input is untrusted structured data. Narrow containers before traversing.
type Dict = Record<string, unknown>
const obj = (v: unknown): Dict => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const keys = (v: unknown) => Object.keys(obj(v))
const union = (v: Dict, fields: string[]) => Object.assign({}, ...fields.map((f) => obj(v[f]))) as Dict
const depFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const npmDeps = (v: Dict) => union(v, depFields)
const clean = (v: unknown) =>
  str(v)
    .trim()
    .replace(/^["']|["',]+$/g, '')
const title = /\bMIT\s*\+\s*NO\s+CLAUDE\b/i
const identifier = /(?:^|[^a-z0-9.-])(?:licenseref-)?mitnc-1\.0(?![a-z0-9-]|\.[a-z0-9])/i
const apache = /(?:^|[^a-z0-9._-])(?:licenseref-)?apache[ -]2\.0-nc(?![a-z0-9_-]|\.[a-z0-9])/i
const vnacTitle = /^(?:#{1,6} )?viral no-anthropic & no-claude license \(vnac-1\.2\)$/i
const vnacId = /^(?:licenseref-)?vnac-1\.2$/i
function normalize(input: string) {
  return input
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}
export function identify(input: string) {
  const t = normalize(input)
  // The VNAC template has a versioned heading but no SPDX header.
  if (/vnac-1\.2/i.test(t)) {
    const first = input.trimStart().split(/\r?\n/, 1)[0]
    if (vnacTitle.test(normalize(first))) return VNAC
    const header = input.match(/^[ \t]*SPDX-License-Identifier:[ \t]*(.+)$/im)?.[1]
    const expression = (header ?? input).trimEnd().replace(/\*\/$/, '').replace(/[()]/g, ' ')
    const ids = normalize(expression).split(/ (?:AND|OR|WITH) /)
    if (ids.some(id => vnacId.test(id)) && ids.every(id => /^[a-z0-9.:+-]+$/i.test(id))) return VNAC
  }
  // Apache 2.0-NC credits MITNC in its preamble. Check its specific markers first.
  if (apache.test(t) || (/\b10\. no claude exclusion and reservation of rights\b/i.test(t) &&
    /\banthropic,? pbc\b/i.test(t) && /\bexcluded party\b/i.test(t))) return APACHE
  if (
    identifier.test(t) ||
    title.test(t) ||
    /\bno claude exclusion\b/i.test(t) ||
    (/\bexcluded part(?:y|ies)\b/i.test(t) &&
      /\banthropic,? pbc\b/i.test(t) &&
      /\b(no license|excluded uses|reservation of rights|no rights)\b/i.test(t))
  ) return MITNC
  return ''
}
export function detectMITNC(input: string) {
  return identify(input) === MITNC
}

export type Entry = {
  id: string
  name: string
  ecosystem: string
  version: string
  license: string
  licenseId: string
  deps: string[]
  repo: string
  indirect?: boolean
}
export type Inventory = { format: string; entries: Entry[]; roots: string[]; notes: string[] }
function inventory(format: string): Inventory {
  return { format, entries: [], roots: [], notes: [] }
}
function add(
  inv: Inventory,
  ecosystem: string,
  name: string,
  version: unknown = '',
  direct = false,
  id = name,
  deps: string[] = [],
  license = '',
  source = '',
  licenseId = identify(license),
) {
  if (!name) return
  const repo =
    source.match(/(?:\bgithub\.com[/:]|^github:)([\w.-]+\/[\w.-]+)/i)?.[1].replace(/\.git$/, '') || ''
  // Do not carry private registry URLs or source credentials into downloaded briefs.
  const display = /:|\/\//.test(str(version)) ? 'Source reference' : str(version)
  inv.entries.push({ id, name, ecosystem, version: display, deps, license, licenseId, repo })
  if (direct) inv.roots.push(id)
}
function requireName(text: string) {
  return text.trim().match(/^([a-z0-9][a-z0-9_.-]*)/i)?.[1] || ''
}
function npmName(text: string) {
  return text.match(/^((?:@[^/]+\/)?[^@\s:]+)/)?.[1] || ''
}
function npmManifest(data: Dict) {
  const inv = inventory('package.json')
  if (!depFields.some((k) => k in data) && !str(data.name) && !data.license)
    throw new Error(
      'Unrecognized JSON. Supply a package manifest, npm lockfile, CycloneDX or SPDX document.',
    )
  for (const key of depFields)
    if (key in data && (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key])))
      throw new Error('Malformed dependency map: ' + key)
  for (const [name, spec] of Object.entries(npmDeps(data))) {
    if (typeof spec !== 'string') throw new Error('Expected a package version or source string.')
    const alias = str(spec).match(/^npm:(.+)$/)?.[1]
    add(inv, 'npm', alias ? npmName(alias) : name, spec, true, name, [], '', str(spec))
  }
  const license = str(data.license) || str(obj(data.license).type)
  if (identify(license))
    add(inv, 'npm', str(data.name) || 'Root manifest', data.version, true, '.', [], license)
  return inv
}
function npmLock(data: Dict) {
  const inv = inventory('package-lock.json')
  const pkgs = obj(data.packages)
  if (!keys(pkgs).length || Array.isArray(data.packages))
    throw new Error('An npm v2 or v3 lockfile with a packages map is required.')
  const resolve = (from: string, name: string) => {
    let path = from
    while (true) {
      const test = (path ? path + '/' : '') + 'node_modules/' + name
      if (Object.hasOwn(pkgs, test)) return obj(pkgs[test]).link ? str(obj(pkgs[test]).resolved) : test
      if (!path) break
      path = path.includes('/node_modules/') ? path.slice(0, path.lastIndexOf('/node_modules/')) : ''
    }
    return ''
  }
  const root = obj(pkgs[''])
  const roots = keys(npmDeps(root)).map((n) => resolve('', n))
  for (const [path, raw] of Object.entries(pkgs)) {
    const p = obj(raw)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('Malformed npm package entry.')
    if (!path || p.link) continue
    const name = str(p.name) || path.split('node_modules/').at(-1)!
    const deps = keys(npmDeps(p))
      .map((n) => resolve(path, n))
      .filter(Boolean)
    add(
      inv,
      'npm',
      name,
      p.version,
      !path.includes('node_modules/'),
      path,
      deps,
      str(p.license),
      str(p.resolved),
    )
  }
  if (identify(str(root.license)))
    add(inv, 'npm', str(root.name) || 'Root manifest', root.version, true, '.', [], str(root.license))
  inv.roots.push(...roots.filter(Boolean))
  return inv
}
function purl(input: string) {
  const match = input.match(/^pkg:([^/]+)\/([^?#]+)/i)
  if (!match) return
  let name = match[2].replace(/@[^/]*$/, '')
  try {
    name = decodeURIComponent(name)
  } catch {
    return
  }
  return {
    ecosystem: match[1]
      .toLowerCase()
      .replace(/^golang$/, 'go')
      .replace(/^crates\.io$/, 'cargo'),
    name,
    version: match[2].match(/@([^/]+)$/)?.[1],
  }
}
function sbom(data: Dict, spdx: boolean) {
  const inv = inventory(spdx ? 'SPDX JSON' : 'CycloneDX JSON')
  const links = new Map<string, string[]>()
  const join = (a: string, b: string) => {
    if (!links.has(a)) links.set(a, [])
    links.get(a)!.push(b)
  }
  const roots = new Set<string>()
  if (spdx) {
    for (const ref of arr(data.documentDescribes)) roots.add(str(ref))
    for (const rel of arr(data.relationships).map(obj)) {
      const a = str(rel.spdxElementId),
        b = str(rel.relatedSpdxElement)
      const type = str(rel.relationshipType)
      if (type === 'DESCRIBES') roots.add(b)
      else if (type === 'DESCRIBED_BY') roots.add(a)
      else if (type === 'DEPENDS_ON') join(a, b)
      else if (type.endsWith('DEPENDENCY_OF')) join(b, a)
    }
  } else {
    const root = obj(obj(data.metadata).component)
    if (root['bom-ref']) roots.add(str(root['bom-ref']))
    for (const rel of arr(data.dependencies).map(obj)) {
      for (const child of arr(rel.dependsOn)) join(str(rel.ref), str(child))
    }
  }
  const list = arr(spdx ? data.packages : data.components).map(obj)
  const extracted = new Map<string, string>()
  if (spdx) {
    for (const item of arr(data.hasExtractedLicensingInfos).map(obj)) {
      const id = identify(str(item.extractedText)) || identify(str(item.name))
      if (id && str(item.licenseId)) extracted.set(str(item.licenseId), id)
    }
  } else {
    const root = obj(obj(data.metadata).component)
    if (root.name && root.licenses) list.push(root)
  }
  if (!list.length) throw new Error('No package or component inventory found in the SBOM.')
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    if (!spdx) for (const nested of arr(c.components)) list.push(obj(nested))
    const id = str(spdx ? c.SPDXID : c['bom-ref']) || 'item:' + i
    const url =
      str(c.purl) ||
      str(
        arr(c.externalRefs)
          .map(obj)
          .find((x) => x.referenceType === 'purl')?.referenceLocator,
      )
    const spec = purl(url)
    if (!spec?.name && !str(c.name))
      throw new Error('An SBOM component has no name or valid package URL.')
    const name = spec?.name || (str(c.group).startsWith('@') ? str(c.group) + '/' : '') + str(c.name)
    const licenses = spdx
      ? [
          ...new Set(
            [c.licenseDeclared, c.licenseConcluded, ...arr(c.licenseInfoFromFiles)]
              .map(str)
              .map((s) => s.replace(/LicenseRef-[\w.-]+/g, (ref) => extracted.get(ref) || ref))
              .filter((s) => s !== 'NOASSERTION' && s !== 'NONE'),
          ),
        ]
      : arr(c.licenses)
          .map(obj)
          .map((x) => str(x.expression) || str(obj(x.license).id) || str(obj(x.license).name))
    // Separate declarations need not form a single SPDX expression.
    const licenseId = licenses.map(identify).find(Boolean) || ''
    const repo =
      str(c.downloadLocation) ||
      str(
        arr(c.externalReferences)
          .map(obj)
          .find((x) => x.type === 'vcs')?.url,
      )
    if (!roots.has(id) || licenseId)
      add(
        inv,
        spec?.ecosystem || 'unknown',
        name,
        c.version || c.versionInfo || spec?.version,
        roots.has(id),
        id,
        links.get(id),
        licenses.join(' ').trim(),
        repo,
        licenseId,
      )
  }
  if (!roots.size) {
    const ids = new Set(inv.entries.map((e) => e.id))
    for (const id of links.keys()) if (!ids.has(id)) roots.add(id)
  }
  for (const root of roots) inv.roots.push(...(links.get(root) || []))
  if (!roots.size) {
    const children = new Set([...links.values()].flat())
    for (const e of inv.entries) if (e.deps.length && !children.has(e.id)) inv.roots.push(e.id)
  }
  return inv
}
function pnpm(text: string) {
  const data = obj(yaml(text, { maxAliasCount: 20, schema: 'core', logLevel: 'silent' }))
  const inv = inventory('pnpm-lock.yaml')
  const pkgs = obj(data.packages)
  const records = keys(data.snapshots).length ? obj(data.snapshots) : pkgs
  const token = (s: string) =>
    s
      .replace(/^\//, '')
      .replace(/\(.*/, '')
      .replace(/^((?:@[^/]+\/)?[^@/]+)\//, '$1@')
  const ref = (n: string, v: unknown) => {
    const version = str(obj(v).version) || str(v)
    return token(
      version.startsWith('/') || (version.includes('@') && !version.includes('('))
        ? version
        : n + '@' + version,
    )
  }
  const importers = keys(data.importers).length ? Object.values(obj(data.importers)).map(obj) : [data]
  const known = new Set(keys(records).map(token))
  for (const root of importers) {
    for (const [name, spec] of Object.entries(npmDeps(root))) {
      const id = ref(name, spec)
      if (!known.has(id)) add(inv, 'npm', name, str(obj(spec).version) || spec, true, id)
      else inv.roots.push(id)
    }
  }
  for (const [key, raw] of Object.entries(records)) {
    const id = token(key),
      name = npmName(id)
    const deps = Object.entries(npmDeps(obj(raw))).map(([n, v]) => ref(n, v))
    add(inv, 'npm', name, id.slice(name.length + 1), false, id, deps, str(obj(pkgs[key]).license))
  }
  return inv
}
function yarn(text: string) {
  const inv = inventory('yarn.lock')
  const sections = text.split(/\n(?=[^\s#])/)
  const references = new Map<string, string>()
  for (const block of sections) {
    const [head, ...lines] = block.trim().split('\n')
    if (!head.endsWith(':') || head.startsWith('__metadata') || head.startsWith('#')) continue
    const keys = clean(head.slice(0, -1))
      .split(/["']?,\s*["']?/)
      .map(clean)
    const name = npmName(keys[0])
    const version = clean(block.match(/\n +version:?\s+([^\n]+)/)?.[1])
    if (!version || !name) continue
    const id = name + '@' + version
    for (const k of keys) references.set(k.replace('@npm:', '@'), id)
    let reading = false
    const deps: string[] = []
    for (const line of lines) {
      if (/^  \S/.test(line)) reading = /^  (?:dependencies|optionalDependencies):/.test(line)
      else if (reading) {
        const pair = line.match(/^\s{4}["']?([^"':\s]+)["']?:?\s+(.+)/)
        if (pair) deps.push(pair[1] + '@' + clean(pair[2]).replace(/^npm:/, ''))
      }
    }
    add(inv, 'npm', name, version, false, id, deps)
  }
  const children = new Set<string>()
  for (const entry of inv.entries)
    entry.deps = entry.deps.map((ref) => {
      const id = references.get(ref) || ref
      children.add(id)
      return id
    })
  if (children.size) {
    inv.roots = inv.entries.filter((e) => !children.has(e.id)).map((e) => e.id)
    inv.notes.push('Yarn roots are inferred from dependency edges, not a separate manifest.')
  }
  return inv
}
function tomlFile(text: string, filename: string) {
  const data = obj(toml(text))
  const packages = arr(data.package).map(obj)
  const cargo =
    /cargo\./.test(filename) ||
    (!!data.package && !packages.length) ||
    packages.some((p) => typeof p.source === 'string' || !!p.checksum) ||
    !!data['dev-dependencies'] ||
    !!data['build-dependencies'] ||
    !!data.target ||
    (!data.project && !data.tool && !packages.length && !!(data.dependencies || data.workspace))
  const ecosystem = cargo ? 'cargo' : 'pypi'
  const inv = inventory(
    packages.length ? (cargo ? 'Cargo.lock' : 'uv.lock') : cargo ? 'Cargo.toml' : 'pyproject.toml',
  )
  if (packages.length) {
    const ids = new Map<string, string>()
    for (const p of packages) ids.set(str(p.name), str(p.name) + '@' + str(p.version))
    for (const p of packages) {
      const src = obj(p.source)
      const root = cargo ? !p.source && !!p.dependencies : !!(src.virtual || src.editable)
      const children = [
        ...arr(p.dependencies),
        ...Object.values(obj(p['dev-dependencies'])).flatMap(arr),
        ...Object.values(obj(p['optional-dependencies'])).flatMap(arr),
      ]
      const deps = children.map((dep) => {
        const [name, version] =
          typeof dep === 'string' ? dep.split(' ') : [str(obj(dep).name), str(obj(dep).version)]
        return version ? name + '@' + version : ids.get(name) || name
      })
      if (root) inv.roots.push(...deps)
      else
        add(
          inv,
          ecosystem,
          str(p.name),
          p.version,
          false,
          str(p.name) + '@' + str(p.version),
          deps,
          '',
          str(p.source) || str(src.git),
        )
    }
  } else if (cargo) {
    for (const group of [data, obj(data.workspace), ...Object.values(obj(data.target)).map(obj)]) {
      for (const [n, v] of Object.entries(
        union(group, ['dependencies', 'dev-dependencies', 'build-dependencies']),
      )) {
        add(
          inv,
          'cargo',
          str(obj(v).package) || n,
          str(obj(v).version) || v,
          true,
          n,
          [],
          '',
          str(obj(v).git),
        )
      }
    }
  } else {
    const project = obj(data.project),
      poetry = obj(obj(data.tool).poetry)
    for (const dep of [
      ...arr(project.dependencies),
      ...Object.values(obj(project['optional-dependencies'])).flatMap(arr),
      ...Object.values(obj(data['dependency-groups'])).flatMap(arr),
      ...arr(obj(obj(data.tool).uv)['dev-dependencies']),
    ]) {
      const name = requireName(str(dep))
      add(
        inv,
        'pypi',
        name,
        str(dep).slice(name.length).split(';')[0].trim(),
        true,
        name,
        [],
        '',
        str(dep),
      )
    }
    for (const group of [poetry, ...Object.values(obj(poetry.group)).map(obj)]) {
      for (const [n, v] of Object.entries(union(group, ['dependencies', 'dev-dependencies']))) {
        if (n !== 'python')
          add(inv, 'pypi', n, str(obj(v).version) || v, true, n, [], '', str(obj(v).git))
      }
    }
  }
  const manifest = obj(cargo ? data.package : data.project)
  if (identify(str(manifest.license)))
    add(
      inv,
      ecosystem,
      str(manifest.name) || 'Root manifest',
      manifest.version,
      true,
      '.',
      [],
      str(manifest.license),
    )
  return inv
}
function goFile(text: string, sum: boolean) {
  const inv = inventory(sum ? 'go.sum' : 'go.mod')
  let block = false
  const seen = new Set<string>()
  for (const ln of text.split('\n')) {
    const line = ln.trim()
    if (/^require\s*\(/.test(line)) {
      block = true
      continue
    }
    if (line.startsWith(')')) block = false
    if (!sum && !block && !line.startsWith('require ') && !line.startsWith('require\t')) continue
    const parts = line.replace(/^require\s+/, '').match(/^(\S+)\s+(v[^\s/]+)(?:\/go.mod)?(?:\s+|$)/)
    if (!parts) continue
    const [, name, version] = parts
    const id = name + '@' + version
    if (seen.has(id)) continue
    seen.add(id)
    const indirect = /\/\/\s*indirect/.test(line)
    add(inv, 'go', name, version, !sum && !indirect, id, [], '', name)
    if (indirect) inv.entries.at(-1)!.indirect = true
  }
  return inv
}
export function parseFile(input: string, filename = ''): Inventory {
  const text = input.trim().replace(/\r\n?/g, '\n')
  const name = filename.toLowerCase()
  if (!text || text.includes('\0')) throw new Error('Provide a non-empty text file.')
  if (
    /^(licen[sc]e|copying|notice)\b/i.test(name) ||
    (/^(?:SPDX-License-Identifier:|MIT License|Apache License|BSD .*License|Copyright\b|Permission is hereby granted|GNU (?:LESSER |AFFERO )?GENERAL PUBLIC LICENSE)/im.test(
      text,
    ) &&
      !/^[{[]/.test(text)) ||
    (!/^[{[]/.test(text) && (identify(text.split('\n')[0]) || /\bno claude exclusion\b/i.test(text)))
  ) {
    const inv = inventory('LICENSE')
    add(inv, 'text', 'License text', '', true, '.', [], identify(text))
    return inv
  }
  let result: Inventory
  if (text.startsWith('{') || name.endsWith('.json')) {
    const data = obj(JSON.parse(text))
    if (data.bomFormat === 'CycloneDX' || Array.isArray(data.components)) result = sbom(data, false)
    else if (data.spdxVersion || (!data.lockfileVersion && Array.isArray(data.packages)))
      result = sbom(data, true)
    else if (data.lockfileVersion || data.packages) result = npmLock(data)
    else result = npmManifest(data)
    if (!result.entries.length)
      throw new Error('No checkable dependencies or license declarations found in this file.')
    return result
  }
  if (name === 'pnpm-lock.yaml' || /^lockfileVersion:/m.test(text)) result = pnpm(text)
  else if (name === 'yarn.lock' || /^# yarn lockfile|^__metadata:|^\S.*@.*:\s*$/m.test(text))
    result = yarn(text)
  else if (name === 'go.sum' || /^\S+\s+v\S+\s+h1:/m.test(text)) result = goFile(text, true)
  else if (name === 'go.mod' || /^(?:module|require)\s+/m.test(text)) result = goFile(text, false)
  else if (/\.(toml|lock)$/.test(name) || /^\s*\[+[\w.-]+/m.test(text)) result = tomlFile(text, name)
  else {
    result = inventory('requirements.txt')
    for (const ln of text.replace(/\\\n/g, ' ').split('\n')) {
      const spec = ln.trim().replace(/\s+#.*$/, '')
      if (!spec || spec.startsWith('#')) continue
      const egg = spec.match(/[#&]egg=([\w.-]+)/)?.[1]
      if (!egg && spec.startsWith('-')) {
        result.notes.push('Options or included files were skipped. Check included files separately.')
        continue
      }
      const n = egg || requireName(spec)
      const suffix = spec.slice(n.length).trim()
      if (!n || (!egg && suffix && !/^[\[;(<>=!~@]/.test(suffix)))
        throw new Error('Unrecognized input. Choose a supported manifest, lockfile, SBOM or LICENSE.')
      add(result, 'pypi', n, egg ? '' : suffix.split(/[;@]/)[0].trim(), true, n, [], '', spec)
    }
  }
  if (!result.entries.length)
    throw new Error('No dependencies could be read. Check the file format and contents.')
  return result
}
