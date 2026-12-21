import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { Report } from "../model.js";
import { ID } from "../detector.js";

const rules = [
  { id: "MITNC001", name: "DirectOrLocalMITNC", description: "Direct or local MITNC-1.0 license" },
  { id: "MITNC002", name: "IndirectMITNC", description: "Transitive or unresolved MITNC-1.0 license" },
  { id: "MITNC003", name: "MITNCLicenseDrift", description: "License Drift: declaration differs from MITNC-1.0 evidence" }
];

export function sarif(report: Report) {
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json", version: "2.1.0",
    runs: [{
      tool: { driver: { name: "mitnc-audit", rules: rules.map(rule => ({
        id: rule.id, name: rule.name, shortDescription: { text: rule.description },
        help: { text: "Verify the exact release, preserve notices and Section 2, and reconcile the SBOM." },
        properties: { tags: ["license", "compliance"] }
      })) } },
      results: report.findings.map(f => {
        const chain = f.chain.join(" -> ");
        const label = f.severity === "WARN" ? "License Drift: " + f.declared + " vs " + ID : ID;
        const uri = posix.join(report.sarifPrefix || "", f.file).split("/").map(encodeURIComponent).join("/");
        const fingerprint = createHash("sha256").update(JSON.stringify([
          f.rule, f.file, f.ecosystem, f.name, f.version, f.chain
        ])).digest("hex");
        return {
          ruleId: f.rule, ruleIndex: rules.findIndex(r => r.id === f.rule),
          level: f.severity === "WARN" ? "warning" : "error",
          message: { text: f.severity + " " + label + " (" + f.scope + "): " + chain + ". Evidence: " + f.evidence },
          locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: 1 } } }],
          partialFingerprints: { "mitncFinding/v1": fingerprint },
          properties: { severity: f.severity, scope: f.scope, ecosystem: f.ecosystem, chain: f.chain,
            declarationSource: f.declarationSource, evidence: f.evidence }
        };
      })
    }]
  };
}
