import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { Report } from "../model.js";

const rules = [
  { id: "MITNC001", name: "DirectOrLocalMITNC", description: "Direct or local MITNC-1.0, Apache 2.0-NC or VNAC-1.2 evidence" },
  { id: "MITNC002", name: "IndirectMITNC", description: "Transitive or unresolved MITNC-1.0, Apache 2.0-NC or VNAC-1.2 evidence" },
  { id: "MITNC003", name: "MITNCLicenseDrift", description: "License Drift: declaration differs from license evidence" }
];

export function sarif(report: Report) {
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json", version: "2.1.0",
    runs: [{
      tool: { driver: { name: "mitnc-audit", rules: rules.map(rule => ({
        id: rule.id, name: rule.name, shortDescription: { text: rule.description },
        help: { text: "Verify the exact release. Review upstream HEAD before upgrades or git installs." },
        properties: { tags: ["license", "compliance"] }
      })) } },
      results: report.findings.map(f => {
        const chain = f.chain.join(" -> ");
        const label = (f.severity === "WARN" ? "License Drift: " + f.declared + " vs " : "") +
          f.evidenceScope + " " + f.actual;
        const uri = posix.join(report.sarifPrefix || "", f.file).split("/").map(encodeURIComponent).join("/");
        const fingerprint = createHash("sha256").update(JSON.stringify([
          f.rule, f.file, f.ecosystem, f.name, f.version, f.chain, f.actual, f.evidenceScope
        ])).digest("hex");
        return {
          ruleId: f.rule, ruleIndex: rules.findIndex(r => r.id === f.rule),
          level: f.severity === "WARN" ? "warning" : "error",
          message: { text: f.severity + " " + label + " (" + f.scope + "): " + chain + ". Evidence: " + f.evidence },
          locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: 1 } } }],
          partialFingerprints: { "mitncFinding/v1": fingerprint },
          properties: { severity: f.severity, scope: f.scope, ecosystem: f.ecosystem, chain: f.chain,
            declarationSource: f.declarationSource, evidence: f.evidence, evidenceScope: f.evidenceScope, license: f.actual }
        };
      })
    }]
  };
}
