import { ID } from "../detector.js";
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
  const lines = ["mitnc-audit | " + ID, border, "| " + line + " |", border,
    "Index: " + clean(report.index.source) + " (" + report.index.packages + " packages)"];
  for (const f of report.findings) {
    lines.push("", f.severity.padEnd(9) + clean(label(f)) + "  [" + f.scope + "]",
      "         " + clean(f.chain.join(" -> ")));
    for (const path of f.alternateChains ?? []) lines.push("         " + clean(path.join(" -> ")));
    if (f.pathsTruncated) lines.push("         Additional paths omitted. See the JSON graph.");
    if (f.severity === "WARN") lines.push("         License Drift: " + clean(f.declared ?? "") + " -> " + ID +
      (f.declarationSource === "snapshot index" ? " (indexed declaration)" : ""));
    lines.push("         " + clean(f.file) + (f.file === f.evidence ? "" : " | " + clean(f.evidence)) +
      (f.repo ? " | " + clean(f.repo) : ""));
  }
  lines.push("", report.findings.length
    ? "Review the pinned release, correct the SBOM and retain Section 1 notices and Section 2 terms."
    : "No MITNC-1.0 evidence found in the scanned inputs.");
  for (const note of report.notes) lines.push("Note: " + note);
  return lines.join("\n");
}

function legal(report: Report) {
  const lines = ["# MITNC-1.0 compliance brief", "", summary(report), "",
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
        code(origin + (f.repo ? " (" + f.repo + ")" : "")) + " |");
    }
  } else lines.push("No MITNC-1.0 evidence found in the scanned inputs. This is not a clearance opinion.");
  lines.push("", "## License Drift", "");
  if (!drift.length) lines.push("No conflicting declarations found.");
  for (const f of drift) lines.push("- " + code(label(f)) + ": " + code(f.declared ?? "") +
    " in " + code(f.declarationSource ?? f.file) + " differs from " + code(ID) + ". Verify the release and reconcile the SBOM.");
  for (const note of report.notes) lines.push("", "Note: " + note);
  lines.push("", "## Review checklist", "",
    "- [ ] Section 1: preserve copyright, permission notice and Section 2 in copies or substantial portions. Keep redistributions, sublicenses and derivatives, including derived datasets, weights and benchmarks, subject to Section 2.",
    "- [ ] Section 2(a)-(b): check recipients and processing against the Excluded Party definition, including Anthropic, PBC, its affiliates and parties acting on their behalf.",
    "- [ ] Section 2(c): do not sublicense, transfer, sell or knowingly provide the work or covered derivatives to an Excluded Party. Public hosting alone is not a breach. Independent users may choose their own tools for their own non-Anthropic purposes.",
    "- [ ] Review service terms and retention settings. Independent use grants Anthropic, PBC and its affiliates no rights to retain, train on, evaluate, distill or otherwise use the work.",
    "- [ ] EU DSM Art. 4(3) TDM opt-out: " + (exposures.length
      ? "MITNC-1.0 reserves rights against Excluded Parties. Confirm the reservation in the exact release and preserve applicable machine-readable notices."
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
