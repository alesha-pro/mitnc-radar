import { ID } from "../detector.js";
import { obj, rows, str, type Component, type Obj, type Report } from "../model.js";

function licenses(c: Component) {
  if (c.matched) return [{ expression: ID }];
  const value = c.declared;
  if (!value || /^(?:NOASSERTION|NONE|UNKNOWN)$/i.test(value)) return undefined;
  return /^(?:MIT|MIT-0|ISC|Apache-2\.0|BSD-[23]-Clause|Unlicense|CC0-1\.0)$/.test(value)
    ? [{ license: { id: value } }] : [{ license: { name: value } }];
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
    purl: purl(c), licenses: licenses(c)
  };
}

/** SPDX LicenseRef belongs in expression, not CycloneDX's SPDX ID enum. */
export function cyclonedx(report: Report): Obj {
  const doc = report.bom;
  const base = { $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX", specVersion: "1.5" };
  if (doc && ["1.4", "1.5"].includes(String(doc.specVersion))) {
    const patches = new Set(report.components.filter(c => c.matched &&
      !rows(c.original?.licenses).some(row => str(row.expression).includes(ID))).map(c => c.original));
    // Copy, do not mutate input or carry invalid digital signatures.
    const copy = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(copy);
      if (!value || typeof value !== "object") return value;
      const item = obj(value);
      const result = Object.fromEntries(Object.entries(item)
        .filter(([name]) => name !== "signature").map(([name, v]) => [name, copy(v)]));
      if (patches.has(item)) result.licenses = [{ expression: ID }];
      return result;
    };
    return { ...obj(copy(doc)), ...base, version: (Number(doc.version) || 0) + 1 };
  }
  const roots = report.components.filter(c => c.root);
  const root = roots.length === 1 ? roots[0] : undefined;
  return {
    ...base, version: 1, metadata: root ? { component: build(root) } : undefined,
    components: report.components.filter(c => c !== root).map(build),
    dependencies: report.components.map(c => ({ ref: c.id, dependsOn: c.children }))
  };
}
