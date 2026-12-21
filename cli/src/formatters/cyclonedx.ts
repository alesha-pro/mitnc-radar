import { identify } from "../detector.js";
import { obj, rows, str, type Component, type Obj, type Report } from "../model.js";

function licenses(c: Component) {
  if (c.artifactLicense) {
    if (c.declared && identify(c.declared) && /\b(?:AND|OR|WITH)\b/.test(c.declared))
      return [{ expression: c.declared }];
    return [{ expression: c.artifactLicense }];
  }
  // Only a concrete release declaration can fill a missing field. A repo
  // manifest or an indexed custom license cannot establish artifact terms.
  const value = c.declared || (!identify(c.registryLicense ?? "") ? c.registryLicense : undefined);
  if (!value || /^(?:NOASSERTION|NONE|UNKNOWN)$/i.test(value)) return undefined;
  return /^(?:MIT|MIT-0|ISC|Apache-2\.0|BSD-[23]-Clause|Unlicense|CC0-1\.0)$/.test(value)
    ? [{ license: { id: value } }] : [{ license: { name: value } }];
}

function properties(c: Component, existing: unknown) {
  if (!c.upstreamLicense) return existing;
  const other = rows(existing).filter(p =>
    !["mitnc:upstream-license", "mitnc:license-drift", "mitnc:review", "mitnc:upstream-repo"].includes(str(p.name)));
  if (c.artifactLicense && !c.upstreamDrift) return other.length ? other : undefined;
  const fields = [
    { name: "mitnc:upstream-license", value: c.upstreamLicense },
    { name: "mitnc:license-drift", value: String(!!c.upstreamDrift) },
    { name: "mitnc:review", value: "Check upstream HEAD before the next upgrade or git install" }
  ];
  if (c.upstreamRepo) fields.push({ name: "mitnc:upstream-repo", value: c.upstreamRepo });
  return [...other, ...fields];
}

function purl(c: Component) {
  if (c.purl) return c.purl;
  if (!["npm", "cargo", "go", "pypi"].includes(c.ecosystem)) return;
  return "pkg:" + (c.ecosystem === "go" ? "golang" : c.ecosystem) + "/" +
    c.name.split("/").map(encodeURIComponent).join("/") + (c.version ? "@" + encodeURIComponent(c.version) : "");
}

function build(c: Component) {
  return {
    "bom-ref": c.id, name: c.name, version: c.version || undefined, type: c.root ? "application" : "library",
    purl: purl(c), licenses: licenses(c), properties: properties(c, undefined)
  };
}

/** SPDX LicenseRef belongs in expression, not CycloneDX's SPDX ID enum. */
export function cyclonedx(report: Report): Obj {
  const doc = report.bom;
  const base = { $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX", specVersion: "1.5" };
  if (doc && ["1.4", "1.5", "1.6", "1.7"].includes(String(doc.specVersion))) {
    const patches = new Map(report.components.filter(c => c.matched && c.original).map(c => [c.original, c]));
    // Copy, do not mutate input or carry invalid digital signatures.
    const copy = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(copy);
      if (!value || typeof value !== "object") return value;
      const item = obj(value);
      const result = Object.fromEntries(Object.entries(item)
        .filter(([name]) => name !== "signature").map(([name, v]) => [name, copy(v)]));
      const component = patches.get(item);
      if (component) {
        const original = rows(item.licenses);
        if (component.artifactLicense && original.length <= 1 && !original.some(row =>
          str(row.expression).split(/[\s()]+/).includes(component.artifactLicense!))) {
          result.licenses = licenses(component);
        } else if (!item.licenses && !component.artifactLicense) {
          result.licenses = licenses(component);
        }
        result.properties = properties(component, result.properties);
      }
      return result;
    };
    return { ...obj(copy(doc)), ...(Number(doc.specVersion) <= 1.5 ? base : {}),
      version: (Number(doc.version) || 0) + 1 };
  }
  const roots = report.components.filter(c => c.root);
  const root = roots.length === 1 ? roots[0] : undefined;
  return {
    ...base, version: 1, metadata: root ? { component: build(root) } : undefined,
    components: report.components.filter(c => c !== root).map(build),
    dependencies: report.components.map(c => ({ ref: c.id, dependsOn: c.children }))
  };
}
