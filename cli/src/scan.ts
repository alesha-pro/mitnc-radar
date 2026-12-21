import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { detectLicense, isLicenseFile, isMITNC } from "./detector.js";
import { Graph, json, key, type FileMap, type Options, type Package, type Vertex } from "./model.js";
import { javascript, nodePackage } from "./parsers/node.js";
import { go, metadata, native, tomlPackage } from "./parsers/native.js";
import { sbom } from "./parsers/sbom.js";

const manifests = new Set(["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock",
  "pyproject.toml", "requirements.txt", "uv.lock", "poetry.lock", "Cargo.toml", "Cargo.lock",
  "go.mod", "go.sum", "METADATA", "PKG-INFO"]);
const bomName = /^(?:bom|.*\.(?:cdx|spdx))\.json$/i;
const ignore = new Set([".git", ".hg", ".svn", "__pycache__", ".mypy_cache", ".cache", ".next"]);
const sourceName = /\.(?:[cm]?[jt]sx?|pyi?|rs|go|[ch](?:pp)?|java|kt|rb|swift|sh|php|cs)$/i;
const unix = (path: string) => path.split(sep).join("/");

function variants(files: FileMap, names: string[]) {
  const present = names.filter(name => files.has(name));
  if (present.length < 2) return [files];
  return present.map(keep => new Map([...files].filter(([name]) => name === keep || !present.includes(name))));
}

// Local evidence may correct an SBOM only for the same ecosystem and release.
// Do not transfer an installed license to another version or an unpinned range.
function correlate(graphs: Graph[]) {
  const licenses = new Map<string, string>();
  const identity = (node: Vertex) => key(node.ecosystem, node.name) + "@" + node.version;
  for (const graph of graphs) {
    for (const node of graph.nodes.values()) {
      if (node.licenseFile && node.version && node.ecosystem !== "other")
        licenses.set(identity(node), node.licenseFile);
    }
  }
  if (!licenses.size) return;
  for (const graph of graphs) {
    for (const node of graph.nodes.values()) {
      if (node.version && !node.licenseFile && (node.original || node.ref))
        node.verified ??= licenses.get(identity(node));
    }
  }
}

function headerMatch(path: string) {
  const buffer = Buffer.allocUnsafe(8192);
  const fd = openSync(path, "r");
  try {
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    const header = buffer.toString("utf8", 0, size);
    return header.split(/\r?\n/).some(line => {
      const value = line.match(/^\s*(?:\/\/+|#|\/\*+|\*)\s*SPDX-License-Identifier:\s*(.+)$/i)?.[1];
      return value && isMITNC(value);
    });
  } finally { closeSync(fd); }
}

function localManifest(files: FileMap, fallback: string) {
  for (const name of ["METADATA", "PKG-INFO", "package.json", "pyproject.toml", "Cargo.toml"]) {
    const entry = files.get(name);
    if (!entry) continue;
    if (name === "package.json") return nodePackage(json(entry.text), fallback, entry.source);
    if (name.endsWith(".toml")) return tomlPackage(name, entry.text, entry.source, fallback);
    return metadata(entry.text, entry.source, fallback);
  }
}

/** Walk only regular files. Installed trees are opt-in and are never executed. */
export function scan(options: Options) {
  const target = resolve(options.path);
  const dir = statSync(target).isDirectory() ? target : dirname(target);
  const input = options.sbom ? resolve(options.sbom) : dir === target ? undefined : target;
  const out = options.out && resolve(options.out);
  const graphs: Graph[] = [];
  let count = 0;
  const display = (file: string) => unix(relative(dir, file));
  const read = (path: string) => {
    count++;
    return { text: readFileSync(path, "utf8"), source: display(path) };
  };
  let selected: Graph | undefined;
  if (input && (options.sbom || bomName.test(basename(input)) ||
      (input.endsWith(".json") && !manifests.has(basename(input))))) {
    const file = read(input);
    selected = sbom(json(file.text), file.source);
    if (!options.scanNodeModules && !options.scanVenv) return { graphs: [selected], count, dir };
  }

  const installs = new Map<string, Vertex>();
  function local(pkg: Package, evidence: string | undefined, existing?: Vertex) {
    if (existing && ((pkg.version && existing.version && pkg.version !== existing.version) ||
        (pkg.name && existing.name && pkg.name !== existing.name))) existing = undefined;
    if (existing) {
      if (pkg.declared) existing.declared = pkg.declared;
      if (pkg.repository) existing.repository = pkg.repository;
      if (evidence || isMITNC(pkg.declared ?? "")) {
        existing.local = true;
        existing.licenseFile = evidence;
        existing.source = pkg.source;
      }
      return;
    }
    const g = new Graph(pkg.source);
    g.add("", { ...pkg, licenseFile: evidence, local: true });
    graphs.push(g);
  }
  function visit(path: string, installed = false) {
    const fallback = basename(path);
    const files: FileMap = new Map();
    const children: string[] = [];
    let license: string | undefined;
    let header: string | undefined;
    const entries = readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const name = entry.name;
      const full = join(path, name);
      if (full === out || (!selected && input && full !== input)) continue;
      if (entry.isDirectory()) {
        if (ignore.has(name) || (name === "node_modules" && !options.scanNodeModules) ||
          ([".venv", "venv", "site-packages"].includes(name) && !options.scanVenv)) continue;
        if (name === "licenses" && fallback.endsWith(".dist-info")) {
          for (const nested of readdirSync(full, { withFileTypes: true, recursive: true })) {
            if (!nested.isFile()) continue;
            const item = read(join(nested.parentPath, nested.name));
            if (!/^readme\b/i.test(nested.name) && detectLicense("LICENSE", item.text)) license = item.source;
          }
        } else children.push(full);
      } else if (entry.isFile() && (!selected || installed)) {
        if (isLicenseFile(name)) {
          const item = read(full);
          if (detectLicense(name, item.text)) license ??= item.source;
        } else if (manifests.has(name)) {
          files.set(name, read(full));
        } else if (!installed && bomName.test(name)) {
          const file = read(full);
          graphs.push(sbom(json(file.text), file.source));
        } else if (!installed && !header && sourceName.test(name) && headerMatch(full)) {
          count++;
          header = display(full);
        }
      }
    }
    // A licensed source file does not relicense its parent package.
    if (header && !license) local({ name: basename(header), ecosystem: "other", source: header }, header);
    const evidence = license;
    try {
      if (installed || files.has("METADATA") || files.has("PKG-INFO")) {
        const pkg = localManifest(files, fallback);
        const existing = installs.get(path);
        if (pkg || evidence) local(pkg ?? existing ?? { name: fallback, ecosystem: "other", source: evidence! },
          evidence, existing);
      } else {
        const projects = [
          ...variants(files, ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"]).map(f => javascript(f, fallback)),
          ...variants(files, ["uv.lock", "poetry.lock"]).map(f => native(f, fallback, "pypi")),
          native(files, fallback, "cargo"), go(files, fallback)].filter((g): g is Graph => !!g);
        for (const g of projects) {
          if (evidence) g.nodes.get("")!.licenseFile = evidence;
          for (const [id, item] of g.nodes) {
            if (item.ecosystem === "npm" && id.startsWith("node_modules/") &&
              !id.split("/").includes("..")) installs.set(join(path, id), item);
          }
          graphs.push(g);
        }
        if (!projects.length && evidence) local({ name: fallback, ecosystem: "other", source: evidence }, evidence);
      }
    } catch (err) {
      throw new Error((display(path) || ".") + ": " + (err as Error).message);
    }
    for (const child of children) {
      visit(child, installed || ["node_modules", ".venv", "venv", "site-packages"].includes(basename(child)));
    }
  }
  visit(dir, ["node_modules", ".venv", "venv", "site-packages"].includes(basename(dir)));
  if (selected) graphs.unshift(selected);
  correlate(graphs);
  return { graphs: selected ? [selected] : graphs, count, dir };
}
