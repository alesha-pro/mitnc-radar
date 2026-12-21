import { existsSync, readFileSync } from "node:fs";
import { basename, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ID, identify } from "./detector.js";
import { json, key, list, rows, str, type Finding, type Graph, type Obj, type Options,
  type Report, type Scope, type Vertex } from "./model.js";
import { scan } from "./scan.js";

const snapshot = fileURLToPath(new URL("../../data/snapshot.json", import.meta.url));
const fallback = fileURLToPath(new URL("../data/fallback-index.json", import.meta.url));
const version = (s: string) => s.replace(/^v(?=\d)/, "");
const valid = (s: string) => !!s && !/^(unknown|latest|n\/a|\*)$/i.test(s);

async function loadIndex(path?: string) {
  const location = path ?? (existsSync(snapshot) ? snapshot : fallback);
  const remote = /^https?:\/\//i.test(location);
  let text: string;
  let source: string;
  if (remote) {
    const url = new URL(location);
    source = url.origin + url.pathname;
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("Index request failed: HTTP " + response.status);
    text = await response.text();
  } else {
    text = readFileSync(location, "utf8");
    source = path ? basename(path) : location === fallback ? "bundled fallback" : "data/snapshot.json";
  }
  const doc = json(text);
  if (!Array.isArray(doc.packages) || (doc.repos !== undefined && !Array.isArray(doc.repos)))
    throw new Error("Invalid snapshot: expected packages and optional repos arrays");
  const repos = new Map<string, Obj>();
  const packages = new Map<string, Obj[]>();
  const byName = new Map<string, Set<string>>();
  function put(eco: string, name: string, entry: Obj) {
    const id = key(eco, name);
    const names = byName.get(name) ?? new Set();
    names.add(id);
    byName.set(name, names);
    const values = packages.get(id) ?? [];
    values.push(entry);
    packages.set(id, values);
  }
  for (const record of rows(doc.repos)) {
    const license = identify(str(record.license_id)) || (record.mitnc_verified === true &&
      (record.mitnc_version ? identify(str(record.mitnc_version)) : ID));
    if (license && str(record.full_name))
      repos.set(str(record.full_name).toLowerCase(), { ...record, license_id: license });
  }
  for (const pkg of rows(doc.packages)) {
    if (!str(pkg.name) || !str(pkg.ecosystem)) throw new Error("Index package missing ecosystem or name");
    const repo = repos.get(str(pkg.repo).toLowerCase());
    const license = identify(str(pkg.actual_license)) || repo?.license_id || identify(str(pkg.declared_license));
    if (license) put(str(pkg.ecosystem), str(pkg.name), { ...pkg, actual_license: license });
  }
  // Some verified repositories do not yet have a registry record. Avoid
  // inventing a cross-product when multiple ecosystems share one repository.
  for (const record of repos.values()) {
    const eco = list(record.ecosystems).map(str);
    if (eco.length !== 1) continue;
    for (const name of list(record.packages).map(str)) {
      if (name && !packages.has(key(eco[0]!, name))) put(eco[0]!, name, {
        repo: record.full_name, actual_license: record.license_id,
        declared_license: record.manifest_license_declared, license_drift: record.license_drift
      });
    }
  }
  function find(node: Vertex): (Obj & { basis: string }) | undefined {
    const repo = repos.get(node.repository?.toLowerCase() ?? "");
    let id = key(node.ecosystem, node.name);
    const candidates = byName.get(node.name);
    if (node.ecosystem === "other" && candidates?.size === 1) id = [...candidates][0]!;
    const entries = packages.get(id) ?? [];
    const v = version(node.version ?? "");
    const pkg = entries.find(entry => valid(v) && version(str(entry.version)) === v)
      ?? entries.find(entry => !valid(v) || !valid(str(entry.version)));
    if (pkg) return { ...pkg, basis: valid(v) && valid(str(pkg.version)) ? "indexed release" : "indexed package (version unverified)" };
    if (repo && !entries.length) return { repo: repo.full_name, declared_license: repo.manifest_license_declared,
      license_drift: repo.license_drift, actual_license: repo.license_id,
      basis: "verified repository (version unverified)" };
  }
  return { find, info: { source, generated_at: str(doc.generated_at) || undefined,
    packages: doc.packages.length, verifiedRepos: repos.size } };
}

/** One linear traversal per project. Keep the complete graph even when
 * reporting every possible path would be exponential. */
function paths(g: Graph) {
  const previous = new Map<string, string>();
  const incoming = new Map<string, string[]>();
  const queue = [...g.roots];
  const reached = new Set(queue);
  for (const id of queue) {
    for (const child of g.nodes.get(id)?.children ?? []) {
      if (!g.nodes.has(child)) continue;
      const parents = incoming.get(child) ?? [];
      parents.push(id);
      incoming.set(child, parents);
      if (reached.has(child)) continue;
      reached.add(child);
      previous.set(child, id);
      queue.push(child);
    }
  }
  return (node: Vertex) => {
    const parent = previous.get(node.id);
    const scope: Scope = node.local || node.licenseFile || g.roots.has(node.id) ? "local"
      : parent === undefined ? "unresolved" : g.roots.has(parent) ? "direct" : "transitive";
    const names = (ids: string[]) => ids.map(id => g.nodes.get(id)!.name).reverse();
    const primary = [node.id];
    while (previous.has(primary.at(-1)!)) primary.push(previous.get(primary.at(-1)!)!);
    const chain = names(primary);
    const alternatives: string[][] = [];
    let truncated = false;
    if (primary.some(id => (incoming.get(id)?.length ?? 0) > 1)) {
      const stack = [{ id: node.id, index: 0 }];
      const seen = new Set([node.id]);
      let budget = Math.max(g.nodes.size * 4, 4096);
      while (stack.length) {
        if (alternatives.length >= 31 || --budget <= 0) { truncated = true; break; }
        const top = stack.at(-1)!;
        const root = g.roots.has(top.id);
        const next = incoming.get(top.id)?.[top.index++];
        if (root || next === undefined) {
          if (root) {
            const ids = stack.map(e => e.id);
            if (ids.length !== primary.length || ids.some((v, i) => v !== primary[i])) alternatives.push(names(ids));
          }
          seen.delete(top.id);
          stack.pop();
        } else if (!seen.has(next)) {
          stack.push({ id: next, index: 0 });
          seen.add(next);
        }
      }
    }
    return { scope, chain, alternateChains: alternatives.length ? alternatives : undefined, pathsTruncated: truncated || undefined };
  };
}

export async function audit(options: Options): Promise<Report> {
  const index = await loadIndex(options.index);
  const { graphs, count, dir } = scan(options);
  const report: Report = {
    index: index.info, findings: [], components: [], notes: [],
    summary: { CRITICAL: 0, HIGH: 0, WARN: 0, files: count, components: 0 },
    bom: graphs.length === 1 ? graphs[0]?.bom : undefined,
    sarifPrefix: process.env.GITHUB_WORKSPACE ? relative(process.env.GITHUB_WORKSPACE, dir).split(sep).join("/") : undefined
  };
  if (index.info.source === "bundled fallback")
    report.notes.push("Limited offline index. Supply a current snapshot with --index for broader coverage.");
  if (!count) report.notes.push("No supported manifests, license files or SBOMs found.");
  const reported = new Set<string>();
  for (const [i, graph] of graphs.entries()) {
    const route = paths(graph);
    const ref = (id: string) => i + ":" + id;
    for (const node of graph.nodes.values()) {
      const hit = index.find(node);
      const explicit = identify(node.declared ?? "");
      const artifactLicense = node.artifactLicense || explicit;
      const upstreamLicense = identify(str(hit?.actual_license));
      const changedFamily = !!artifactLicense && !!upstreamLicense && artifactLicense !== upstreamLicense;
      const actual = artifactLicense || upstreamLicense;
      const declaration = node.declared || str(hit?.declared_license);
      const drift = !node.declared && typeof hit?.license_drift === "boolean"
        ? hit.license_drift : !!declaration && identify(declaration) !== actual && !/^see license in /i.test(declaration);
      const evidence = node.licenseFile || node.verified || (explicit ? "license declaration" : hit?.basis);
      report.components.push({ ...node, id: ref(node.id), root: graph.roots.has(node.id),
        artifactLicense, upstreamLicense, upstreamRepo: str(hit?.repo) || undefined,
        upstreamDrift: upstreamLicense ? (artifactLicense ? changedFamily : drift) : undefined,
        registryLicense: hit?.basis === "indexed release" ? str(hit.declared_license) || undefined : undefined,
        children: [...node.children].filter(id => graph.nodes.has(id)).map(ref), matched: !!evidence });
      if (!evidence || !actual) continue;
      const path = route(node);
      const critical = path.scope === "local" || path.scope === "direct";
      const finding: Finding = {
        severity: critical ? "CRITICAL" : "HIGH", rule: critical ? "MITNC001" : "MITNC002",
        name: node.name, version: node.version || undefined, ecosystem: node.ecosystem,
        file: node.licenseFile ?? node.source, evidence, repo: str(hit?.repo) || undefined,
        declarationSource: node.declared ? node.source : declaration ? "snapshot index" : undefined,
        declared: declaration || undefined, actual, evidenceScope: artifactLicense ? "artifact" : "upstream", ...path
      };
      const origin = JSON.stringify([finding.file, finding.ecosystem, finding.name, finding.version,
        finding.scope, finding.declared, finding.chain, node.ref, actual, finding.evidenceScope]);
      if (reported.has(origin)) continue;
      reported.add(origin);
      report.findings.push(finding);
      if (drift) {
        report.findings.push({ ...finding, file: node.source, rule: "MITNC003", severity: "WARN" });
      }
      if (changedFamily && upstreamLicense && hit) {
        report.findings.push({ ...finding, rule: "MITNC003", severity: "WARN", actual: upstreamLicense,
          declared: artifactLicense, declarationSource: node.licenseFile || node.verified || node.source,
          evidence: hit.basis, evidenceScope: "upstream" });
      }
    }
  }
  const order = { CRITICAL: 0, HIGH: 1, WARN: 2 };
  report.findings.sort((a, b) => order[a.severity] - order[b.severity] || a.name.localeCompare(b.name));
  for (const f of report.findings) report.summary[f.severity]++;
  report.summary.components = report.components.length;
  if (report.findings.some(f => f.evidenceScope === "upstream"))
    report.notes.push("Upstream HEAD is not the shipped license. Review the next upgrade or git install.");
  if (report.findings.some(f => f.scope === "unresolved"))
    report.notes.push("Unresolved: the input does not establish a root path. Verify reachability before release.");
  if (report.findings.some(f => f.evidence.includes("version unverified")))
    report.notes.push("Package or repository matches without version evidence require release verification.");
  return report;
}

export const policies = ["none", "critical", "high", "warn"] as const;
export function exitCode(report: Report, threshold: string) {
  const limit = policies.findIndex(s => s === threshold);
  if (limit < 0) throw new Error("Invalid --fail-on: " + threshold);
  return report.findings.some(f => policies.findIndex(s => s === f.severity.toLowerCase()) <= limit) ? 2 : 0;
}
