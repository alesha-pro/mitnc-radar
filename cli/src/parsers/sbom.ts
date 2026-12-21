import { identify } from "../detector.js";
import { Graph, list, obj, repo, rows, str, type Obj, type Package } from "../model.js";

function purlInfo(purl: string) {
  const match = purl.match(/^pkg:([^/]+)\/([^?#]+)/i);
  if (!match) return;
  const type = match[1]!.toLowerCase();
  const rest = match[2]!;
  const split = rest.lastIndexOf("@");
  const versioned = split > rest.lastIndexOf("/");
  const name = decodeURIComponent(versioned ? rest.slice(0, split) : rest);
  return { ecosystem: type === "golang" ? "go" : type, name,
    version: versioned ? decodeURIComponent(rest.slice(split + 1)) : "" };
}

function component(doc: Obj, source: string, spdx: boolean): Package {
  const refs = rows(spdx ? doc.externalRefs : doc.externalReferences);
  const purl = str(doc.purl) || str(refs.find(ref => str(ref.referenceType).toLowerCase() === "purl")?.referenceLocator);
  const parsed = purlInfo(purl);
  const name = str(doc.name);
  const group = str(doc.group);
  const license = rows(doc.licenses).map(row => {
    const item = obj(row.license);
    return str(row.expression) || str(item.id) || str(item.name);
  }).filter(Boolean).join(" AND ");
  const vcs = refs.find(ref => ref.type === "vcs");
  return {
    name: parsed?.name || (group && !name.startsWith(group + "/") ? group + "/" : "") + name,
    ecosystem: parsed?.ecosystem ?? "other", version: str(doc.version ?? doc.versionInfo) || parsed?.version,
    purl, ref: str(doc["bom-ref"] ?? doc.SPDXID),
    declared: spdx ? str(doc.licenseDeclared) || str(doc.licenseConcluded) : license,
    source, repository: repo(vcs?.url ?? doc.downloadLocation ?? doc.homepage),
    original: spdx ? undefined : doc
  };
}

function cyclone(doc: Obj, source: string) {
  const graph = new Graph(source, doc);
  function add(item: Obj, root = false) {
    const pkg = component(item, source, false);
    const id = pkg.ref || "component:" + graph.nodes.size;
    if (graph.nodes.has(id)) throw new Error("Duplicate CycloneDX bom-ref: " + id);
    graph.add(id, { ...pkg, root });
    for (const nested of rows(item.components)) graph.link(id, add(nested));
    return id;
  }
  const meta = obj(obj(doc.metadata).component);
  if (meta.name) add(meta, true);
  for (const item of rows(doc.components)) add(item);
  for (const dep of rows(doc.dependencies)) {
    for (const child of list(dep.dependsOn)) graph.link(str(dep.ref), str(child));
  }
  if (!graph.roots.size) {
    for (const node of graph.nodes.values()) if (node.original?.type === "application") graph.roots.add(node.id);
  }
  return graph;
}

function spdx(doc: Obj, source: string) {
  const graph = new Graph(source);
  const roots = new Set(list(doc.documentDescribes).map(str));
  const relationships = rows(doc.relationships);
  for (const rel of relationships) {
    if (rel.relationshipType === "DESCRIBES") roots.add(str(rel.relatedSpdxElement));
    if (rel.relationshipType === "DESCRIBED_BY") roots.add(str(rel.spdxElementId));
  }
  const refs = new Map<string, string>();
  for (const item of rows(doc.hasExtractedLicensingInfos)) {
    const license = identify(str(item.extractedText)) || identify(str(item.name));
    if (license && str(item.licenseId)) refs.set(str(item.licenseId), license);
  }
  for (const item of rows(doc.packages)) {
    const pkg = component(item, source, true);
    const id = pkg.ref || "package:" + graph.nodes.size;
    if (graph.nodes.has(id)) throw new Error("Duplicate SPDXID: " + id);
    const values = [pkg.declared, str(item.licenseConcluded), ...list(item.licenseInfoFromFiles).map(str)];
    const artifactLicense = values.map(value => identify(value ?? "") ||
      value?.split(/[\s()]+/).map(token => refs.get(token)).find(Boolean)).find(Boolean);
    pkg.declared = refs.get(pkg.declared ?? "") || pkg.declared;
    graph.add(id, { ...pkg, root: roots.has(id), artifactLicense,
      verified: artifactLicense ? "SPDX license evidence" : undefined });
  }
  for (const rel of relationships) {
    const from = str(rel.spdxElementId);
    const to = str(rel.relatedSpdxElement);
    const type = str(rel.relationshipType);
    if (type === "DEPENDS_ON" || type === "CONTAINS") graph.link(from, to);
    if (type === "CONTAINED_BY" || type.endsWith("DEPENDENCY_OF")) graph.link(to, from);
  }
  return graph;
}

export function sbom(doc: Obj, source: string) {
  if (doc.bomFormat === "CycloneDX") {
    if (doc.components !== undefined && !Array.isArray(doc.components))
      throw new Error("Invalid CycloneDX components: " + source);
    return cyclone(doc, source);
  }
  if (str(doc.spdxVersion).startsWith("SPDX-2.")) {
    if (doc.packages !== undefined && !Array.isArray(doc.packages))
      throw new Error("Invalid SPDX packages: " + source);
    return spdx(doc, source);
  }
  throw new Error("Expected CycloneDX JSON or SPDX JSON: " + source);
}
