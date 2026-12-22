import { APACHE, ID, VNAC } from "../detector.js";
import type { Finding, Report } from "../model.js";
import { cyclonedx } from "./cyclonedx.js";
import { sarif } from "./sarif.js";

export const formats = ["table", "json", "sarif", "cyclonedx", "legal-md"] as const;
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
  .replace(/\u2014/g, "-").replace(/[\u00ab\u00bb]/g, '"').replace(/\s+/g, " ").trim();
const label = (f: Finding) => f.ecosystem + ":" + f.name + (f.version ? "@" + f.version : "");
const code = (text: string) => "\u0060" + clean(text).replaceAll("\u0060", "'").replaceAll("|", "\\|") + "\u0060";
const summary = ({ summary: s }: Report) => "CRITICAL " + s.CRITICAL + "  |  HIGH " + s.HIGH +
  "  |  WARN " + s.WARN + "  |  Components " + s.components;

function table(report: Report) {
  const line = summary(report);
  const border = "+" + "-".repeat(line.length + 2) + "+";
  const lines = ["mitnc-audit | MITNC-1.0 + Apache 2.0-NC + VNAC-1.2", border, "| " + line + " |", border,
    "Index: " + clean(report.index.source) + " (" + report.index.packages + " packages)"];
  for (const f of report.findings) {
    lines.push("", f.severity.padEnd(9) + clean(label(f)) + "  [" + f.scope + "]",
      "         " + f.evidenceScope + ": " + f.actual, "         " + clean(f.chain.join(" -> ")));
    for (const path of f.alternateChains ?? []) lines.push("         " + clean(path.join(" -> ")));
    if (f.pathsTruncated) lines.push("         Additional paths omitted. See the JSON graph.");
    if (f.severity === "WARN") lines.push("         License Drift: " + clean(f.declared ?? "") + " -> " + f.actual +
      (f.declarationSource === "snapshot index" ? " (indexed declaration)" : ""));
    lines.push("         " + clean(f.file) + (f.file === f.evidence ? "" : " | " + clean(f.evidence)) +
      (f.repo ? " | " + clean(f.repo) : ""));
  }
  lines.push("", report.findings.length
    ? "Verify the pinned release and retain its notices before changing an SBOM."
    : "No MITNC-1.0, Apache 2.0-NC or VNAC-1.2 evidence found in the scanned inputs.");
  for (const note of report.notes) lines.push("Note: " + note);
  return lines.join("\n");
}

function legal(report: Report) {
  const lines = ["# MITNC-1.0, Apache 2.0-NC and VNAC-1.2 compliance brief", "", summary(report), "",
    "Index: " + code(report.index.source) + (report.index.generated_at ? " as of " + code(report.index.generated_at) : "") +
    ". Findings describe license evidence, not a conclusion of breach.", ""];
  const drift = report.findings.filter(f => f.severity === "WARN");
  const exposures = report.findings.filter(f => f.severity !== "WARN");
  if (exposures.length) {
    lines.push("## Affected components", "", "| Scope | Component | Dependency path | Evidence |",
      "| --- | --- | --- | --- |");
    for (const f of exposures) {
      const origin = f.file === f.evidence ? f.file : f.file + ": " + f.evidence;
      lines.push("| " + f.scope + " | " + code(label(f)) + " | " + code(f.chain.join(" -> ")) + " | " +
        code(f.evidenceScope + ": " + f.actual + " / " + origin + (f.repo ? " (" + f.repo + ")" : "")) + " |");
    }
  } else lines.push("No matching license evidence found in the scanned inputs. This is not a clearance opinion.");
  lines.push("", "## License Drift", "");
  if (!drift.length) lines.push("No conflicting declarations found.");
  for (const f of drift) lines.push("- " + code(label(f)) + ": " + code(f.declared ?? "") +
    " in " + code(f.declarationSource ?? f.file) + " differs from " + f.evidenceScope + " " + code(f.actual) +
    ". Verify the release before changing the SBOM.");
  for (const note of report.notes) lines.push("", "Note: " + note);
  lines.push("", "## Review checklist", "");
  if (exposures.some(f => f.actual === APACHE)) lines.push(
    "- [ ] Apache 2.0-NC Section 4: retain applicable notices, include the license and mark modified files.",
    "- [ ] Section 10: copyright and patent grants exclude Anthropic, PBC and other Excluded Parties. Check the no-pass-through rule and independent use in Section 10(c).");
  if (exposures.some(f => f.actual === ID)) lines.push(
    "- [ ] Section 1: preserve copyright, permission notice and Section 2 in copies or substantial portions. Keep redistributions, sublicenses and derivatives, including derived datasets, weights and benchmarks, subject to Section 2.",
    "- [ ] Section 2(a)-(b): check recipients and processing against the Excluded Party definition, including Anthropic, PBC, its affiliates and parties acting on their behalf.",
    "- [ ] MITNC-1.0 Section 2(c): do not sublicense, transfer, sell or knowingly provide the work or covered derivatives to an Excluded Party. Public hosting alone is not a breach. Independent users may choose their own tools for their own non-Anthropic purposes.");
  if (exposures.some(f => f.actual === ID || f.actual === APACHE)) lines.push(
    "- [ ] Review service terms and retention settings for MITNC-1.0 and Apache 2.0-NC. Independent use grants Anthropic, PBC and its affiliates no rights to retain, train on, evaluate, distill or otherwise use the work.");
  if (exposures.some(f => f.actual === VNAC)) lines.push(
    "- [ ] Under VNAC-1.2 Section 3, check for knowing supply of Covered Works or Covered AI Materials to Excluded Entities, including through intermediaries.",
    "- [ ] Under VNAC-1.2 Section 4, keep covered material out of Prohibited Models and Anthropic coding agents even in private use. Check background indexing, routing, fallbacks and Claude Code even with a different model.",
    "- [ ] Under VNAC-1.2 Section 5, distribute covered material, including a combined program as a whole, under VNAC-1.2. Include the full license, preserve notices, identify changes and authors, and check third-party terms.");
  lines.push(
    "- [ ] EU DSM Art. 4(3) TDM opt-out: " + (exposures.length
      ? "Confirm the reservation in the exact release and preserve applicable machine-readable notices."
      : "not established by this scan. Review other rights reservations separately."));
  return lines.join("\n");
}

export function format(report: Report, type: string): string {
  switch (type) {
    case "table": return table(report) + "\n";
    case "legal-md": return legal(report) + "\n";
    case "json": return JSON.stringify(report, (k, v) => ["bom", "original", "sarifPrefix"].includes(k) ? undefined : v, 2) + "\n";
    case "sarif": return JSON.stringify(sarif(report), null, 2) + "\n";
    case "cyclonedx": return JSON.stringify(cyclonedx(report), null, 2) + "\n";
    default: throw new Error("Invalid --format: " + type);
  }
}
