import { parse } from "smol-toml";
import { canonical, declared, fields, Graph, list, obj, repo, rows, str, type FileMap,
  type Obj, type Package, type Vertex } from "../model.js";

type Edge = { name: string; version?: string; repository?: string };
function requirement(value: unknown): Edge | undefined {
  const entry = obj(value);
  if (str(entry.name)) return { name: str(entry.name), version: str(entry.version),
    repository: str(entry.repository) || repo(obj(entry.source).git) };
  const match = str(value).match(/^([a-z\d][a-z\d._-]*)(?:\[[^\]]*\])?(?:\s*===?\s*([^\s;,#]+))?/i);
  if (!match) return;
  // Cargo uses "crate 1.2.3 (source)" to disambiguate locked versions.
  return { name: match[1]!, version: match[2] ?? str(value).match(/^\S+ (\d[^\s]*)/)?.[1],
    repository: repo(str(value).split(/\s+@\s+/)[1]) };
}
function tableDeps(value: unknown) {
  return fields(value).map(([name, spec]) => ({
    name: str(obj(spec).package) || name,
    repository: repo(obj(spec).git),
    version: (str(spec) || str(obj(spec).version)).match(/^={1,2}([\w.+-]+)$/)?.[1]
  }));
}
function pyDeps(doc: Obj) {
  const deps = Array.isArray(doc.dependencies) ? list(doc.dependencies) : tableDeps(doc.dependencies);
  const extras = [doc["optional-dependencies"], doc["dev-dependencies"], doc["dependency-groups"]];
  return [...deps, ...extras.flatMap(group => fields(group).flatMap(([, v]) => list(v)))];
}
function cargoDeps(doc: Obj): Edge[] {
  return [doc, ...fields(doc.target).map(([, v]) => obj(v))].flatMap(section =>
    ["dependencies", "dev-dependencies", "build-dependencies"].flatMap(k => tableDeps(section[k])));
}
export function tomlPackage(name: string, text: string, source: string, fallback: string): Package {
  return manifest(name, obj(parse(text)), source, fallback);
}
function manifest(name: string, doc: Obj, source: string, fallback: string): Package {
  const cargo = name === "Cargo.toml";
  const meta = cargo ? obj(doc.package) : { ...obj(obj(doc.tool).poetry), ...obj(doc.project) };
  const urls = obj(meta.urls);
  return {
    name: str(meta.name) || fallback, version: str(meta.version), ecosystem: cargo ? "cargo" : "pypi",
    source, declared: declared(meta.license), repository: repo(meta.repository ?? urls.Repository ?? urls.Source)
  };
}
export function metadata(text: string, source: string, fallback: string): Package {
  const headers = text.split(/\r?\n\r?\n/, 1)[0]!.replace(/\r?\n[ \t]+/g, " ");
  const header = (name: string) => headers.match(new RegExp("^" + name + ":[ \\t]*(.*)$", "im"))?.[1]?.trim();
  return { name: header("Name") || fallback, version: header("Version"), ecosystem: "pypi",
    declared: header("License-Expression") || header("License") ||
      (headers.includes("License :: OSI Approved :: MIT License") ? "MIT" : ""), source };
}

export function native(files: FileMap, fallback: string, eco: "cargo" | "pypi") {
  const cargo = eco === "cargo";
  const filename = cargo ? "Cargo.toml" : "pyproject.toml";
  const file = files.get(filename);
  const lock = cargo ? files.get("Cargo.lock") : files.get("uv.lock") ?? files.get("poetry.lock");
  const reqs = cargo ? undefined : files.get("requirements.txt");
  if (!file && !lock && !reqs) return;
  const doc = file ? obj(parse(file.text)) : {};
  const locked = lock ? rows(obj(parse(lock.text)).package) : [];
  const graph = new Graph((lock ?? file ?? reqs)!.source);
  const root = manifest(filename, doc, file?.source ?? graph.source, fallback);
  const canon = (name: string) => canonical(eco, name);
  const local = (p: Obj) => cargo ? !p.source : [".", "./"].includes(str(obj(p.source).editable ?? obj(p.source).virtual));
  const rootPkg = locked.find(item => local(item) && canon(str(item.name)) === canon(root.name))
    ?? (!file ? locked.find(local) : undefined);
  if (!file && rootPkg) root.name = str(rootPkg.name);
  graph.add("", { ...root, version: root.version || str(rootPkg?.version), root: true });
  const byName = new Map<string, Vertex[]>();
  const ids = new Map<Obj, string>();
  for (const pkg of locked) {
    const name = str(pkg.name);
    if (!name) continue;
    const id = pkg === rootPkg ? "" : "lock:" + ids.size;
    ids.set(pkg, id);
    const item = graph.add(id, { name, ecosystem: eco, version: str(pkg.version),
      declared: declared(pkg.license), source: graph.source,
      repository: repo(pkg.repository) || repo(obj(pkg.source).git ?? obj(pkg.source).url ?? pkg.source),
      root: cargo && !rootPkg && local(pkg) });
    const matches = byName.get(canon(name)) ?? [];
    matches.push(item);
    byName.set(canon(name), matches);
  }
  function connect(parent: string, raw: unknown, source: string) {
    const pair = requirement(raw);
    if (!pair || (!cargo && pair.name === "python")) return;
    const name = canon(pair.name);
    const matches = byName.get(name)?.filter(p => !pair.version || p.version === pair.version) ?? [];
    for (const match of matches) {
      if (!match.repository && pair.repository) match.repository = pair.repository;
      graph.link(parent, match.id);
    }
    if (!matches.length) {
      const id = "spec:" + name + "@" + (pair.version || "");
      graph.add(id, { ...pair, ecosystem: eco, source });
      graph.link(parent, id);
    }
  }
  for (const [doc, id] of ids) {
    const entries = cargo ? list(doc.dependencies) : pyDeps(doc);
    for (const entry of entries) connect(id, entry, graph.source);
  }
  const poetry = obj(obj(doc.tool).poetry);
  const entries = cargo ? cargoDeps(doc) : [
    ...pyDeps(obj(doc.project)), ...pyDeps(poetry), ...tableDeps(poetry["dev-dependencies"]),
    ...fields(poetry.group).flatMap(([, group]) => tableDeps(obj(group).dependencies)),
    ...fields(doc["dependency-groups"]).flatMap(([, v]) => list(v))
  ];
  // The root Cargo.lock entry is authoritative for version-qualified edges.
  const lockedDirect = new Set(cargo ? list(rootPkg?.dependencies).map(d => canon(requirement(d)?.name ?? "")) : []);
  for (const edge of entries) {
    if (!lockedDirect.has(canon(requirement(edge)?.name ?? ""))) connect("", edge, file?.source ?? graph.source);
  }
  if (reqs) {
    for (const line of reqs.text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
      const entry = line.trim();
      if (!entry || /^[-#./]|^(?:\w+:|git\+)/.test(entry)) {
        const egg = entry.match(/[#&]egg=([\w.-]+)/)?.[1];
        if (egg) connect("", { name: egg, repository: repo(entry) }, reqs.source);
        continue;
      }
      connect("", entry, reqs.source);
    }
  }
  return graph;
}

export function go(files: FileMap, fallback: string) {
  const mod = files.get("go.mod");
  const sum = files.get("go.sum");
  if (!mod && !sum) return;
  const graph = new Graph((mod ?? sum)!.source);
  const name = mod?.text.match(/^\s*module\s+"?([^"\s]+)/m)?.[1] ?? fallback;
  graph.add("", { name, ecosystem: "go", source: graph.source, root: true });
  function add(name: string, version: string, direct: boolean, source: string) {
    const id = name + "@" + version;
    graph.add(id, { name, version, ecosystem: "go", repository: repo(name), source });
    if (direct) graph.link("", id);
  }
  let block = false;
  for (const raw of mod?.text.split(/\r?\n/) ?? []) {
    const text = raw.trim().replaceAll('"', "");
    if (/^require\s*\(/.test(text)) { block = true; continue; }
    if (text.startsWith(")")) { block = false; continue; }
    if (!block && !/^require\s+/.test(text)) continue;
    const match = text.replace(/^require\s+/, "").match(/^(\S+)\s+(v\S+)/);
    if (match) add(match[1]!, match[2]!, !/\/\/\s*indirect\b/.test(raw), mod!.source);
  }
  for (const line of sum?.text.split(/\r?\n/) ?? []) {
    const [name, ver, hash] = line.trim().split(/\s+/);
    if (name && ver && hash) add(name, ver.replace(/\/go\.mod$/, ""), false, sum!.source);
  }
  return graph;
}
