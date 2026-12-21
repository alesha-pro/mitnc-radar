import { posix } from "node:path";
import { parse } from "yaml";
import { Graph, declared, fields, json, obj, repo, str, type FileMap, type Obj, type Package } from "../model.js";

function deps(doc: Obj, dev = false): Obj {
  return {
    ...obj(doc.peerDependencies), ...obj(doc.dependencies),
    ...obj(doc.optionalDependencies), ...(dev ? obj(doc.devDependencies) : {})
  };
}

export function nodePackage(doc: Obj, fallback: string, source: string): Package {
  return {
    name: str(doc.name) || fallback, ecosystem: "npm", version: str(doc.version),
    declared: declared(doc.license), repository: repo(doc.repository) || repo(doc.resolved), source
  };
}

function npm(g: Graph, lock: Obj, manifest: Obj) {
  const packages = obj(lock.packages);
  if (!Object.hasOwn(packages, "")) throw new Error("Expected a v2 or v3 package-lock with packages");
  const links = new Map<string, string>();
  const byPath = new Map<string, Obj>();
  for (const [id, raw] of fields(packages)) {
    const doc = obj(raw);
    if (doc.link && str(doc.resolved)) {
      links.set(id, str(doc.resolved));
      continue;
    }
    if (id) {
      const fallback = id.split("node_modules/").at(-1) || id;
      g.add(id, { ...nodePackage(doc, fallback, g.source), root: !id.includes("node_modules/") });
    }
    byPath.set(id, doc);
  }
  for (const [id, doc] of byPath) {
    const root = !id || g.roots.has(id);
    const dependencies = { ...deps(doc, root), ...(!id && deps(manifest, true)) };
    for (const [name, range] of fields(dependencies)) {
      // Walk installation ancestors, including scoped and hoisted dependencies.
      let at = id;
      while (true) {
        const path = (at ? at + "/" : "") + "node_modules/" + name;
        const target = links.get(path) ?? path;
        if (g.nodes.has(target)) {
          g.link(id, target);
          break;
        }
        if (!at) {
          if (root) placeholder(g, id, name, str(range));
          break;
        }
        const parent = posix.dirname(at);
        at = parent === "." || parent === at ? "" : parent;
      }
    }
  }
}

function placeholder(g: Graph, parent: string, name: string, spec: string) {
  const alias = spec.match(/^npm:(.+)@([^@]+)$/);
  const pkg = alias?.[1] ?? name;
  const version = alias?.[2] ?? spec;
  const id = "require:" + pkg + "@" + version;
  g.add(id, { ecosystem: "npm", name: pkg, source: g.source, repository: repo(spec),
    version: /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(version) ? version : "" });
  g.link(parent, id);
}

function parsePnpmKey(id: string) {
  const text = id.replace(/^\//, "").split("(")[0]!;
  const m = text.match(/^(@?[^/]+(?:\/[^/@]+)?)(?:@|\/)([^/]+)$/);
  return m ? { name: m[1]!, version: m[2]!.split("_")[0]! } : null;
}

function pnpm(g: Graph, doc: Obj, manifest: Obj) {
  const entries = fields(doc.snapshots ?? doc.packages);
  const ids = new Map<string, string>();
  for (const [id, raw] of entries) {
    const pair = parsePnpmKey(id);
    if (!pair) continue;
    const meta = obj(obj(doc.packages)[id.split("(")[0]!] ?? raw);
    g.add(id, { ...nodePackage(meta, pair.name, g.source), version: pair.version });
    ids.set(pair.name + "@" + pair.version, id);
  }
  function connect(parent: string, entries: Obj) {
    for (const [name, value] of fields(entries)) {
      const raw = str(obj(value).version) || str(value);
      const spec = raw.replace(/^npm:/, "");
      const target = [name + "@" + spec, spec, "/" + name + "@" + spec, "/" + name + "/" + spec]
        .find(id => g.nodes.has(id)) ?? ids.get(name + "@" + spec.split(/[(_]/)[0]);
      if (target) g.link(parent, target);
      else if (spec.startsWith("link:")) g.link(parent, posix.join(parent, spec.slice(5)));
      else placeholder(g, parent, name, raw);
    }
  }
  for (const [id, raw] of entries) if (g.nodes.has(id)) connect(id, deps(obj(raw)));
  const importers = fields(doc.importers);
  if (!importers.length) importers.push([".", doc]);
  for (const [dir, value] of importers) {
    const id = dir === "." ? "" : dir;
    if (id) g.add(id, { name: dir, root: true, ecosystem: "npm", source: g.source });
    connect(id, { ...(!id && deps(manifest, true)), ...deps(obj(value), true) });
  }
}

// Classic yarn.lock is indentation based, but not YAML. Do not interpret
// arbitrary dependency strings as YAML directives or evaluate them as code.
function classic(text: string) {
  const result: Obj = Object.create(null);
  let item: Obj | undefined;
  let section: Obj | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!line.startsWith(" ") && line.endsWith(":")) {
      item = { dependencies: Object.create(null) };
      result[line.slice(0, -1)] = item;
      section = undefined;
    } else if (item && /^  \S/.test(line)) {
      section = /^  (?:optionalDependencies|dependencies):/.test(line) ? obj(item.dependencies) : undefined;
      const entry = line.match(/^  (version|license)\s+"?([^"]+)"?$/);
      if (entry) item[entry[1]!] = entry[2];
    } else if (section) {
      const edge = line.match(/^    "?([^"\s]+)"?\s+"?([^"]+)"?$/);
      if (edge) section[edge[1]!] = edge[2];
    }
  }
  return result;
}

function yarn(g: Graph, text: string, manifest: Obj) {
  const entries = fields(/^__metadata:/m.test(text) ? parse(text) : classic(text))
    .filter(([id]) => id !== "__metadata");
  const lookup = new Map<string, string>();
  for (const [id, raw] of entries) {
    const doc = obj(raw);
    const selectors = id.replaceAll('"', "").split(/,\s+/);
    const name = (str(doc.resolution) || selectors[0]!).match(/^(.+?)@(?=[^/]|$)/)?.[1];
    if (!name) continue;
    const workspace = str(doc.resolution).includes("@workspace:");
    const target = workspace && str(doc.resolution).endsWith("@workspace:.") ? "" : id;
    if (target) g.add(target, { ...nodePackage(doc, name, g.source), root: workspace });
    for (const selector of selectors) lookup.set(selector.replace("@npm:", "@"), target);
  }
  function connect(parent: string, dependencies: Obj) {
    for (const [name, range] of fields(dependencies)) {
      const target = lookup.get(name + "@" + str(range).replace(/^npm:/, ""));
      if (target !== undefined) g.link(parent, target);
      else placeholder(g, parent, name, str(range));
    }
  }
  for (const [id, doc] of entries) connect(g.nodes.has(id) ? id : "", deps(obj(doc)));
  connect("", deps(manifest, true));
}

export function javascript(files: FileMap, fallback: string) {
  const file = files.get("package.json");
  const manifest = file ? json(file.text) : {};
  const lockName = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].find(name => files.has(name));
  const lock = lockName ? files.get(lockName) : undefined;
  if (!file && !lock) return;
  const g = new Graph((lock ?? file)!.source);
  const data = lockName === "package-lock.json" ? json(lock!.text) : {};
  g.add("", { ...nodePackage({ ...obj(obj(data.packages)[""]), ...manifest },
    str(data.name) || fallback, file?.source ?? g.source), root: true });
  if (lockName === "package-lock.json") npm(g, data, manifest);
  else if (lockName === "pnpm-lock.yaml") pnpm(g, obj(parse(lock!.text)), manifest);
  else if (lockName === "yarn.lock") yarn(g, lock!.text, manifest);
  else for (const [name, range] of fields(deps(manifest, true))) placeholder(g, "", name, str(range));
  return g;
}
