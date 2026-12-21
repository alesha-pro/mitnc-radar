export type Obj = Record<string, unknown>;
export const obj = (value: unknown): Obj =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const rows = (value: unknown): Obj[] => list(value).map(obj);
export const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
export const fields = (value: unknown) => Object.entries(obj(value));
export const json = (text: string): Obj => {
  const doc: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!doc || Array.isArray(doc) || typeof doc !== "object") throw new Error("Expected a JSON object");
  return obj(doc);
};

export function canonical(ecosystem: string, name: string) {
  if (ecosystem === "pypi") return name.toLowerCase().replace(/[-_.]+/g, "-");
  if (ecosystem === "cargo") return name.toLowerCase().replace(/_/g, "-");
  return ecosystem === "npm" ? name.toLowerCase() : name;
}
export function key(eco: string, name: string) {
  return eco + ":" + canonical(eco, name);
}
export interface Package {
  name: string;
  ecosystem: string;
  source: string;
  version?: string;
  declared?: string;
  repository?: string;
  licenseFile?: string;
  artifactLicense?: string;
  verified?: string;
  purl?: string;
  root?: boolean;
  local?: boolean;
  ref?: string;
  /** Original CycloneDX object, when one exists. */
  original?: Obj;
}
export interface Vertex extends Package {
  id: string;
  children: Set<string>;
}
export class Graph {
  nodes = new Map<string, Vertex>();
  roots = new Set<string>();
  // An edge may be declared before its destination has been parsed.
  constructor(public source: string, public bom?: Obj) {}
  add(id: string, pkg: Package) {
    const node = this.nodes.get(id) ?? { ...pkg, id, children: new Set<string>() };
    this.nodes.set(id, node);
    if (pkg.root) this.roots.add(id);
    return node;
  }
  link(parent: string, child: string) {
    if (parent !== child) this.nodes.get(parent)?.children.add(child);
  }
}

export type Severity = "CRITICAL" | "HIGH" | "WARN";
export type Scope = "local" | "direct" | "transitive" | "unresolved";
export interface Finding {
  severity: Severity;
  rule: "MITNC001" | "MITNC002" | "MITNC003";
  ecosystem: string;
  name: string;
  version?: string;
  scope: Scope;
  file: string;
  declared?: string;
  declarationSource?: string;
  actual: string;
  evidenceScope: "artifact" | "upstream";
  evidence: string;
  repo?: string;
  chain: string[];
  alternateChains?: string[][];
  pathsTruncated?: boolean;
}
export interface Component extends Package {
  id: string;
  children: string[];
  matched: boolean;
  upstreamLicense?: string;
  upstreamRepo?: string;
  upstreamDrift?: boolean;
  registryLicense?: string;
}
export interface Report {
  index: { source: string; generated_at?: string; packages: number; verifiedRepos: number };
  summary: Record<Severity, number> & { files: number; components: number };
  findings: Finding[];
  components: Component[];
  notes: string[];
  // Only used for lossless patching, not a second copy in the JSON report.
  bom?: Obj;
  sarifPrefix?: string;
}
export interface Options {
  path: string;
  index?: string;
  sbom?: string;
  scanNodeModules?: boolean;
  scanVenv?: boolean;
  out?: string;
}
export type FileMap = Map<string, { source: string; text: string }>;
export function declared(value: unknown): string {
  return str(value) || str(obj(value).type) || str(obj(value).text);
}
export function repo(value: unknown): string {
  const text = (str(value) || str(obj(value).url)).replace(/^(?:-e|--editable)\s+/, "");
  return (text.match(/^(?:(?:(?:git\+)?(?:https?|ssh|git):\/\/)?(?:git@)?github\.com[/:]|github:)?([\w-]+\/[\w.-]+)(?:$|[\/#?@])/i)?.[1] ?? "")
    .replace(/\.git$/i, "");
}
