#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { format, formats } from "./formatters/index.js";
import { audit, exitCode, policies } from "./resolver.js";

const help = `Usage: mitnc-audit [path] [options]

Scan a project, local source tree, lockfile or SBOM. Default path: .
  --index <path|url>     Snapshot JSON (default: repository snapshot or bundled fallback)
  --format <format>      table (default), json, sarif, cyclonedx, legal-md
  --out <file>           Write the report to a file rather than stdout
  --sarif-out <file>     Also save SARIF for the same run
  --fail-on <level>      none (default), critical, high, warn (inclusive)
  --scan-node-modules    Inspect installed JavaScript packages and licenses
  --scan-venv            Inspect local .venv, venv and site-packages trees
  --sbom <file>          Scan only the given CycloneDX or SPDX JSON document
  --quiet, -q            Suppress the terminal table, but keep machine output
  --version, -v          Show CLI version
  --help, -h             Show this help

Exit codes: 0 policy met, 1 runtime or input error, 2 policy threshold reached.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true, strict: true,
    options: {
      index: { type: "string" }, format: { type: "string", default: "table" },
      out: { type: "string" }, "sarif-out": { type: "string" },
      "fail-on": { type: "string", default: "none" }, sbom: { type: "string" },
      "scan-node-modules": { type: "boolean" }, "scan-venv": { type: "boolean" },
      quiet: { type: "boolean", short: "q" }, version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) { console.log(help); return; }
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    return;
  }
  if (positionals.length > 1) throw new Error("Expected at most one path. Use --help for usage.");
  if (!formats.some(f => f === values.format)) throw new Error("Invalid --format: " + values.format);
  if (!policies.some(p => p === values["fail-on"])) throw new Error("Invalid --fail-on: " + values["fail-on"]);
  const path = positionals[0] ?? ".";
  const sarif = values["sarif-out"];
  const inputs = [path, values.sbom, values.index].filter((v): v is string => !!v).map(v => resolve(v));
  for (const output of [values.out, sarif]) {
    if (output && inputs.includes(resolve(output))) throw new Error("Output cannot overwrite an input");
  }
  if (sarif && values.out && resolve(sarif) === resolve(values.out))
    throw new Error("Choose distinct output paths");
  const report = await audit({ path, index: values.index, sbom: values.sbom, out: values.out,
    scanNodeModules: values["scan-node-modules"], scanVenv: values["scan-venv"] });
  if (sarif) writeFileSync(sarif, format(report, "sarif"));
  if (values.out) writeFileSync(values.out, format(report, values.format));
  else if (!values.quiet || values.format !== "table") process.stdout.write(format(report, values.format));
  process.exitCode = exitCode(report, values["fail-on"]);
}
main().catch((err: unknown) => {
  console.error("mitnc-audit: " + (err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
