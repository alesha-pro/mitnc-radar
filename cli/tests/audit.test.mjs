import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { audit, exitCode } from "../dist/resolver.js";
import { format } from "../dist/formatters/index.js";
import { APACHE, VNAC, detectLicense, identify, isMITNC } from "../dist/detector.js";
import { npm, python, rust, golang, cdx, spdx, index, negative, ID, project } from "./fixtures/projects.mjs";

function setup(t, files, snapshot) {
  const options = project(files, snapshot);
  t.after(() => rmSync(options.path, { recursive: true, force: true }));
  return options;
}
const scan = (t, files, snapshot) => audit(setup(t, files, snapshot));
const cli = (opts, ...args) => spawnSync(process.execPath, ["dist/cli.js", opts.path, "--index", opts.index, ...args],
  { encoding: "utf8", timeout: 10000 });
const counts = report => [report.summary.CRITICAL, report.summary.HIGH, report.summary.WARN];
const output = (report, name) => JSON.parse(format(report, name));

const apacheText = "Apache 2.0-NC License\nSPDX-License-Identifier: " + APACHE +
  "\nThe No Claude exclusion is adapted from MITNC-1.0\n10. NO CLAUDE EXCLUSION AND RESERVATION OF RIGHTS." +
  '\n(a) "Excluded Party" means: (i) Anthropic, PBC';
const vnacTitle = "Viral No-Anthropic & No-Claude License (VNAC-1.2)";
const vnacText = vnacTitle + '\n\n1. Definitions\n"Excluded Entity" means Anthropic, PBC' +
  "\n3. No Anthropic and no indirect supply\n4. No Claude and no Anthropic coding agents";

for (const [name, version] of [["asynch", "0.4.1"], ["asyncmy", "0.3.0"]]) {
  test(name + "@" + version + ": keep shipped Apache-2.0 and flag upstream MITNC for review", async t => {
    const repo = "long2ice/" + name;
    const snapshot = { packages: [{ name, version, ecosystem: "pypi", repo,
      actual_license: ID, declared_license: "Apache-2.0", license_drift: true }] };
    const component = { name, version, type: "library", "bom-ref": "release", purl: "pkg:pypi/" + name + "@" + version,
      licenses: [{ license: { id: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" } }],
      properties: [{ name: "platform", value: "win_amd64" }] };
    const bom = { ...cdx, components: [component], dependencies: [{ ref: "root", dependsOn: ["release"] }] };
    const report = await scan(t, { "bom.json": bom }, snapshot);
    const patched = output(report, "cyclonedx").components[0];
    assert.deepEqual(patched.licenses, component.licenses);
    assert.deepEqual(patched.properties[0], component.properties[0]);
    assert.equal(report.findings.at(-1).evidenceScope, "upstream");
    assert.equal(report.findings.at(-1).rule, "MITNC003");
    const pinned = await scan(t, { "requirements.txt": name + "==" + version }, snapshot);
    const generated = output(pinned, "cyclonedx").components[0];
    assert.deepEqual(generated.licenses, [{ license: { id: "Apache-2.0" } }]);
    for (const pkg of [patched, generated]) {
      const props = Object.fromEntries(pkg.properties.map(p => [p.name, p.value]));
      assert.equal(props["mitnc:license-drift"], "true");
      assert.equal(props["mitnc:upstream-license"], ID);
      assert.equal(props["mitnc:upstream-repo"], repo);
      assert.match(props["mitnc:review"], /upgrade or git install/);
    }
  });
}

for (const [license, body] of [[ID, ID], [APACHE, apacheText], [VNAC, vnacText]]) {
  test("confirmed " + license + " overrides MIT and NOASSERTION only at the same release", async t => {
    const opts = setup(t, {
      "bom.json": { ...cdx, components: ["MIT", "NOASSERTION"].map((value, i) => ({
        name: "demo", version: "1.0.0", type: "library", "bom-ref": "pkg" + i,
        purl: "pkg:npm/demo@1.0.0", licenses: [{ license: { name: value } }]
      })), dependencies: [] },
      "node_modules/demo/package.json": { name: "demo", version: "1.0.0", license: "MIT" },
      "node_modules/demo/LICENSE": body,
    }, { packages: [] });
    const report = await audit({ ...opts, sbom: join(opts.path, "bom.json"), scanNodeModules: true });
    for (const pkg of output(report, "cyclonedx").components)
      assert.deepEqual(pkg.licenses, [{ expression: license }]);
    for (const finding of report.findings) {
      assert.equal(finding.actual, license);
      assert.equal(finding.evidenceScope, "artifact");
    }
    for (const type of ["table", "json", "sarif", "legal-md"]) assert.ok(format(report, type).includes(license));
    if (license === APACHE) assert.match(format(report, "legal-md"), /Section 10\(c\)/);
    if (license === VNAC) {
      const brief = format(report, "legal-md");
      assert.match(brief, /Claude Code/);
      assert.match(brief, /combined program/);
      assert.doesNotMatch(brief, /Independent use|Section 2\(c\)|Section 10\(c\)/);
    }
  });
}

test("Apache 2.0-NC takes priority over MITNC credits, not plain Apache or near misses", async t => {
  assert.equal(identify(apacheText), APACHE);
  assert.equal(isMITNC(apacheText), false);
  assert.equal(identify("Apache 2.0-NC License"), APACHE);
  for (const text of ["Apache-2.0", "Apache License, Version 2.0", "MIT", APACHE + "-extra", APACHE + ".1"])
    assert.equal(identify(text), undefined);
  const doc = { spdxVersion: "SPDX-2.3", packages: [{ name: "sample", SPDXID: "SPDXRef-lib",
    licenseDeclared: "NOASSERTION", licenseConcluded: "LicenseRef-local" }],
    hasExtractedLicensingInfos: [{ licenseId: "LicenseRef-local", extractedText: apacheText }] };
  const report = await scan(t, { "lib.spdx.json": doc });
  assert.deepEqual(output(report, "cyclonedx").components[0].licenses, [{ expression: APACHE }]);
  const locked = await scan(t, { "package-lock.json": { lockfileVersion: 3, packages: {
    "": { name: "app", dependencies: { lib: "1" } }, "node_modules/lib": { version: "1", license: APACHE }
  } } });
  assert.deepEqual(output(locked, "cyclonedx").components[0].licenses, [{ expression: APACHE }]);
});

test("VNAC-1.2 requires a versioned heading or declaration, not a mention", async t => {
  for (const text of [VNAC, "VNAC-1.2", vnacTitle, vnacText, "\ufeff# " + vnacText,
    "(MIT OR " + VNAC + ")", "SPDX-License-Identifier: " + VNAC])
    assert.equal(identify(text), VNAC);
  for (const text of ["VNAC", VNAC + "0", VNAC + ".1", VNAC + "-extra", "VNAC-1.1",
    vnacText.replace("1.2", "1.3"), "See also " + vnacTitle, "Not licensed under " + VNAC,
    "Compare MIT OR " + VNAC, "https://example.org/VNAC-1.2"])
    assert.equal(identify(text), undefined);
  const report = await scan(t, { "README.md": vnacText, "notes.js": 'const example = "' + VNAC + '";',
    "file.c": "/* SPDX-License-Identifier: " + VNAC + " */", "package.json": { name: "app", license: "MIT" } });
  assert.deepEqual(report.findings.map(f => [f.file, f.actual]), [["file.c", VNAC]]);
  const doc = { spdxVersion: "SPDX-2.3", packages: [{ name: "sample", SPDXID: "SPDXRef-lib",
    licenseConcluded: "LicenseRef-local" }],
    hasExtractedLicensingInfos: [{ licenseId: "LicenseRef-local", extractedText: vnacText }] };
  const result = await scan(t, { "lib.spdx.json": doc });
  assert.deepEqual(output(result, "cyclonedx").components[0].licenses, [{ expression: VNAC }]);
});

for (const [repo, license] of [["try-works/apachenc", APACHE], ["d2e2f2/vnac-license", VNAC]]) {
  test(license + " upstream Git and registry evidence never relicenses MIT", async t => {
    const snapshot = { repos: [{ full_name: repo, license_id: license, mitnc_verified: false }],
      packages: [{ ecosystem: "npm", name: "helper-lib", version: "2.3.0", actual_license: license }] };
    const report = await scan(t, { "bom.json": cdx }, snapshot);
    const pkg = output(report, "cyclonedx").components[1];
    assert.deepEqual(pkg.licenses, cdx.components[1].licenses);
    assert.ok(pkg.properties.some(p => p.name === "mitnc:upstream-license" && p.value === license));
    const git = await scan(t, { "package.json": { dependencies: { demo: "github:" + repo } } }, snapshot);
    assert.equal(git.findings[0].actual, license);
  });
}

test("an explicit MITNC release stays MITNC when upstream switches to Apache 2.0-NC", async t => {
  const snapshot = { packages: [{ ecosystem: "npm", name: "helper-lib", version: "2.3.0",
    actual_license: APACHE, declared_license: ID, license_drift: true }] };
  const doc = structuredClone(cdx);
  doc.components[1].licenses = [{ expression: ID }];
  const report = await scan(t, { "bom.json": doc }, snapshot);
  const warning = report.findings.find(f => f.rule === "MITNC003");
  assert.equal(warning.evidenceScope, "upstream");
  assert.equal(warning.declared, ID);
  assert.equal(warning.actual, APACHE);
  const patched = output(report, "cyclonedx").components[1];
  assert.deepEqual(patched.licenses, [{ expression: ID }]);
  assert.ok(patched.properties.some(p => p.name === "mitnc:license-drift" && p.value === "true"));
});

test("canonical full license, SPDX, punctuation, title, exclusion and section evidence", () => {
  const license = readFileSync(new URL("../LICENSE", import.meta.url), "utf8");
  for (const text of [license, license.replaceAll(" -", " \u2014"), "SPDX-License-Identifier: " + ID,
    "MIT + NO CLAUDE", "NO CLAUDE EXCLUSION", "MITNC\u20141.0", "MIT \u2014 NO CLAUDE", "MITNC - 1.0",
    'Section 2. "Excluded Party" means: (i) Anthropic, PBC, its successors and assigns.',
    "No license is granted to an Excluded Party, including Anthropic, PBC."]) {
    assert.equal(detectLicense("LICENSE.txt", text), true, text.slice(0, 50));
  }
  assert.equal(detectLicense("README.md", license), false);
  assert.equal(isMITNC("LicenseRef-MITNC-1.01"), false);
  assert.equal(isMITNC("MITNC-1.0.1"), false);
  assert.equal(isMITNC("(MIT OR LicenseRef-MITNC-1.0)"), true);
});

test("ordinary MIT, MIT-0, BSD, Apache, README and code examples are not evidence", async t => {
  assert.deepEqual(counts(await scan(t, negative)), [0, 0, 0]);
});
test("SCHEMA.md example snapshot resolves ecosystem, repo, version and declared drift", async t => {
  const schema = readFileSync(new URL("../../SCHEMA.md", import.meta.url), "utf8");
  const snapshot = JSON.parse(schema.split("\u0060\u0060\u0060json")[1].split("\u0060\u0060\u0060")[0]);
  const report = await scan(t, { "package.json": { name: "app", dependencies: { "pkg-name": "1.2.3" } } }, snapshot);
  assert.deepEqual(counts(report), [1, 0, 1]);
  assert.equal(report.index.verifiedRepos, 1);
  assert.equal(report.findings[0].repo, "owner/repo");
  assert.equal(report.findings[1].declared, "MIT");
  assert.equal(report.findings[1].declarationSource, "snapshot index");
});
test("vendored NOTICE, COPYING and comment headers are evidence, not symlink targets", async t => {
  const external = setup(t, { "LICENSE": ID });
  const opts = setup(t, {
    "vendor/x/NOTICE": "This distribution is governed by MITNC-1.0.",
    "vendor/y/COPYING.txt": "NO CLAUDE EXCLUSION",
    "src/core.rs": "// SPDX-License-Identifier: " + ID + "\nfn main() {}"
  });
  symlinkSync(external.path, join(opts.path, "linked"));
  const report = await audit(opts);
  assert.deepEqual(counts(report), [3, 0, 0]);
});
test("npm v3 resolves direct, hoisted transitive and installed License Drift", async t => {
  const opts = setup(t, npm);
  assert.deepEqual(counts(await audit(opts)), [1, 1, 0]);
  const report = await audit({ ...opts, scanNodeModules: true });
  assert.deepEqual(counts(report), [2, 1, 1]);
  assert.deepEqual(report.findings.find(f => f.severity === "HIGH").chain, ["my-enterprise-app", "sdk-wrapper", "helper-lib"]);
  const drift = report.findings.at(-1);
  assert.equal(drift.file, "node_modules/drifted-pkg/package.json");
  assert.equal(drift.evidence, "node_modules/drifted-pkg/LICENSE");
  assert.equal(drift.declared, "MIT");
  assert.equal(drift.actual, ID);
  assert.match(format(report, "table"), /License Drift: MIT -> LicenseRef-MITNC-1\.0/);
});
test("npm v2 nested resolution respects the installed version and scoped parent", async t => {
  const lock = { lockfileVersion: 2, packages: {
    "": { name: "root", dependencies: { "@a/parent": "1" } },
    "node_modules/@a/parent": { dependencies: { "helper-lib": "^2" } },
    "node_modules/@a/parent/node_modules/helper-lib": { version: "2.3.0" },
    "node_modules/helper-lib": { version: "0.1.0", license: "MIT" }
  } };
  const report = await scan(t, { "package-lock.json": lock });
  assert.deepEqual(counts(report), [0, 1, 0]);
  assert.deepEqual(report.findings[0].chain, ["root", "@a/parent", "helper-lib"]);
});
test("diamond with a cycle preserves alternatives without infinite traversal", async t => {
  const lock = { lockfileVersion: 3, packages: {
    "": { name: "root", dependencies: { a: "1", b: "1" } },
    "node_modules/a": { dependencies: { "helper-lib": "^2" } },
    "node_modules/b": { dependencies: { "helper-lib": "^2" } },
    "node_modules/helper-lib": { version: "2.3.0", dependencies: { a: "1" } }
  } };
  const [hit] = (await scan(t, { "package-lock.json": lock })).findings;
  assert.deepEqual(hit.chain, ["root", "a", "helper-lib"]);
  assert.deepEqual(hit.alternateChains, [["root", "b", "helper-lib"]]);
});
test("npm manifest alone supports scoped aliases and unrelated ecosystems do not collide", async t => {
  const report = await scan(t, { "package.json": { name: "app", dependencies: {
    local: "npm:@demo/direct@1.0.0", "drift-utils": "1.2.1" } } });
  assert.deepEqual(counts(report), [1, 0, 0]);
  assert.equal(report.findings[0].name, "@demo/direct");
});

for (const [label, filename, text] of [
  ["pnpm 9", "pnpm-lock.yaml", `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      wrapper:
        specifier: ^1
        version: 1.0.0
packages:
  wrapper@1.0.0: {}
  helper-lib@2.3.0: {}
snapshots:
  wrapper@1.0.0:
    dependencies:
      helper-lib: 2.3.0
  helper-lib@2.3.0: {}
`],
  ["pnpm 5", "pnpm-lock.yaml", `lockfileVersion: 5.4
dependencies:
  wrapper: 1.0.0
packages:
  /wrapper/1.0.0:
    dependencies:
      helper-lib: 2.3.0
  /helper-lib/2.3.0: {}
`],
  ["Yarn classic", "yarn.lock", `# yarn lockfile v1
wrapper@^1:
  version "1.0.0"
  dependencies:
    helper-lib "^2"
helper-lib@^2, helper-lib@^2.3:
  version "2.3.0"
`],
  ["Yarn Berry", "yarn.lock", `__metadata:
  version: 8
"wrapper@npm:^1":
  version: 1.0.0
  resolution: "wrapper@npm:1.0.0"
  dependencies:
    helper-lib: "npm:^2"
"helper-lib@npm:^2":
  version: 2.3.0
  resolution: "helper-lib@npm:2.3.0"
`]
]) {
  test(label + " transitive path", async t => {
    const report = await scan(t, { "package.json": { name: "app", dependencies: { wrapper: "^1" } }, [filename]: text });
    assert.deepEqual(counts(report), [0, 1, 0]);
    assert.deepEqual(report.findings[0].chain, ["app", "wrapper", "helper-lib"]);
  });
}
test("pyproject, requirements and uv.lock normalize names and preserve dependencies", async t => {
  const opts = setup(t, python);
  const report = await audit(opts);
  assert.deepEqual(counts(report), [1, 1, 0]);
  assert.deepEqual(report.findings[1].chain, ["metrics-app", "py-sdk", "Drift.Utils"]);
  const installed = await audit({ ...opts, scanVenv: true });
  assert.deepEqual(counts(installed), [2, 1, 1]);
  assert.equal(installed.findings.at(-1).name, "local-lib");
});
test("Poetry lock tables link declared dependencies", async t => {
  const report = await scan(t, {
    "pyproject.toml": '[tool.poetry]\nname="stats"\n[tool.poetry.dependencies]\npython="^3.11"\nsdk="1"\n',
    "poetry.lock": '[[package]]\nname="sdk"\nversion="1"\n[package.dependencies]\ndrift-utils="^1"\n[[package]]\nname="drift-utils"\nversion="1.2.1"\n'
  });
  assert.deepEqual(report.findings[0].chain, ["stats", "sdk", "drift-utils"]);
});
for (const [file, text] of [
  ["pyproject.toml", '[project]\nname="vendored"\nlicense={text="MIT"}\n'],
  ["Cargo.toml", '[package]\nname="vendored"\nlicense="Apache-2.0"\n'],
  ["PKG-INFO", "Name: vendored\nLicense: MIT\n"],
  ["METADATA", "Name: vendored\nLicense-Expression: BSD-3-Clause\n"]
]) {
  test(file + " drift detected next to bundled license", async t => {
    const report = await scan(t, { ["vendor/lib/" + file]: text, "vendor/lib/LICENSE.md": ID });
    assert.deepEqual(counts(report), [1, 0, 1]);
    assert.equal(report.findings.at(-1).name, "vendored");
  });
}
test("Cargo.lock resolves version-qualified edges", async t => {
  const report = await scan(t, rust);
  assert.deepEqual(counts(report), [0, 1, 0]);
  assert.deepEqual(report.findings[0].chain, ["ledger", "sdk", "flow-helper"]);
});
test("go.mod and go.sum coalesce checksums and distinguish direct from unresolved", async t => {
  const report = await scan(t, golang);
  assert.deepEqual(counts(report), [1, 0, 0]);
  assert.deepEqual(report.findings[0].chain, ["example.net/service", "github.com/example/review"]);
  const indirect = await scan(t, { "go.sum": golang["go.sum"] });
  assert.deepEqual(counts(indirect), [0, 1, 0]);
  assert.equal(indirect.findings[0].scope, "unresolved");
});

test("CycloneDX retains MIT, attributes and edges on index-only matches", async t => {
  const report = await scan(t, { "example.cdx.json": cdx });
  assert.deepEqual(counts(report), [1, 1, 1]);
  const result = output(report, "cyclonedx");
  assert.equal(result.specVersion, "1.5");
  assert.equal(result.version, 3);
  assert.deepEqual(result.dependencies, cdx.dependencies);
  assert.deepEqual(result.components[0], cdx.components[0]);
  assert.deepEqual(result.components[1].properties[0], cdx.components[1].properties[0]);
  assert.deepEqual(result.components[1].licenses, cdx.components[1].licenses);
  assert.equal(report.bom.components[1].licenses[0].license.id, "MIT");
  const rescanned = await scan(t, { "bom.json": result });
  assert.deepEqual(counts(rescanned), [1, 1, 1]);
  assert.deepEqual(output(rescanned, "cyclonedx").components, result.components);
});
test("SPDX NOASSERTION is not upgraded on index evidence, inverse relationship preserved", async t => {
  const report = await scan(t, { "billing.spdx.json": spdx });
  assert.deepEqual(counts(report), [1, 1, 1]);
  assert.deepEqual(report.findings[1].chain, ["billing", "py-sdk", "drift-utils"]);
  assert.equal(report.findings[2].declared, "NOASSERTION");
  const result = output(report, "cyclonedx");
  assert.equal(result.specVersion, "1.5");
  const pkg = result.components.find(p => p.name === "drift-utils");
  assert.equal(pkg.licenses, undefined);
  assert.ok(pkg.properties.some(p => p.name === "mitnc:license-drift" && p.value === "true"));
  assert.deepEqual(counts(await scan(t, { "bom.json": result })), [1, 1, 0]);
});
test("SPDX extracted licensing info can establish a conflicting concluded license", async t => {
  const doc = { ...spdx, packages: [{ name: "lib", SPDXID: "SPDXRef-local", licenseDeclared: "MIT",
    licenseConcluded: "LicenseRef-custom" }],
    hasExtractedLicensingInfos: [{ licenseId: "LicenseRef-custom", extractedText: "MIT + NO CLAUDE License" }] };
  assert.deepEqual(counts(await scan(t, { "external.spdx.json": doc })), [0, 1, 1]);
});
test("SARIF 2.1.0 rule references, levels, stable fingerprints and locations", async t => {
  const opts = setup(t, npm);
  const report = await audit({ ...opts, scanNodeModules: true });
  report.sarifPrefix = "";
  const sarif = output(report, "sarif");
  assert.equal(sarif.version, "2.1.0");
  assert.match(sarif.$schema, /sarif-2\.1\.0/);
  const [run] = sarif.runs;
  assert.equal(run.tool.driver.name, "mitnc-audit");
  assert.equal(run.results.length, 4);
  for (const result of run.results) {
    assert.equal(run.tool.driver.rules[result.ruleIndex].id, result.ruleId);
    assert.match(result.message.text, /LicenseRef-MITNC-1\.0/);
    assert.equal(result.level, result.ruleId === "MITNC003" ? "warning" : "error");
    assert.match(result.partialFingerprints["mitncFinding/v1"], /^[a-f0-9]{64}$/);
    const loc = result.locations[0].physicalLocation;
    assert.equal(loc.region.startLine, 1);
    assert.ok(readFileSync(join(opts.path, decodeURIComponent(loc.artifactLocation.uri))).length);
  }
  assert.deepEqual(sarif, output(report, "sarif"));
  report.sarifPrefix = "apps/a b";
  assert.match(output(report, "sarif").runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, /^apps\/a%20b\//);
});
test("installed exact-release evidence corrects an isolated SBOM without an index", async t => {
  const opts = setup(t, { "bom.json": cdx,
    "node_modules/helper-lib/package.json": { name: "helper-lib", version: "2.3.0", license: "MIT" },
    "node_modules/helper-lib/LICENSE": ID,
    "node_modules/sdk-wrapper/package.json": { name: "sdk-wrapper", version: "2.0.0" },
    "node_modules/sdk-wrapper/LICENSE": ID
  }, { packages: [] });
  const report = await audit({ ...opts, sbom: join(opts.path, "bom.json"), scanNodeModules: true });
  assert.deepEqual(counts(report), [1, 1, 1]);
  assert.equal(report.findings.at(-1).evidence, "node_modules/helper-lib/LICENSE");
  const bom = output(report, "cyclonedx");
  assert.equal(bom.components[0].licenses[0].license.id, "MIT");
  assert.equal(bom.components[1].licenses[0].expression, ID);
});
test("all supported lockfiles in one directory are inspected", async t => {
  const report = await scan(t, { ...npm, "yarn.lock": 'other@^1:\n  version "1.0.0"\n  license "MITNC-1.0"\n' });
  assert.ok(report.findings.some(f => f.name === "other" && f.file === "yarn.lock"));
  assert.ok(report.findings.some(f => f.name === "helper-lib" && f.file === "package-lock.json"));
});
test("source headers alone do not create a package drift claim", async t => {
  const report = await scan(t, { "package.json": { name: "app", license: "MIT" },
    "sample.js": "// SPDX-License-Identifier: " + ID });
  assert.deepEqual(counts(report), [1, 0, 0]);
});
test("legal brief describes independent use, flow-down, retention and opt-out", async t => {
  const report = await scan(t, { "bom.json": cdx });
  const text = format(report, "legal-md");
  for (const term of ["License Drift", "Section 1", "Section 2(c)", "Anthropic, PBC",
    "Independent users", "retention", "Art. 4(3)", "TDM opt-out", "transitive"]) assert.ok(text.includes(term));
  assert.doesNotMatch(text, /[\u2014\u00ab\u00bb]/);
});
test("verified repositories and index drift metadata are used; negative records are ignored", async t => {
  const snapshot = structuredClone(index);
  snapshot.packages[1].declared_license = "MIT";
  snapshot.packages[1].license_drift = true;
  snapshot.packages.push({ ecosystem: "npm", name: "clean", actual_license: "MIT" });
  const report = await scan(t, { "package.json": { name: "fork", repository: "git+https://github.com/sample/direct.git",
    dependencies: { clean: "1", "helper-lib": "2.3.0" } } }, snapshot);
  assert.deepEqual(counts(report), [2, 0, 1]);
  assert.equal(report.findings.at(-1).declared, "MIT");
});
test("index-only drift classification is respected, but never masks a local SBOM discrepancy", async t => {
  const snapshot = structuredClone(index);
  snapshot.packages[1].declared_license = "other";
  snapshot.packages[1].license_drift = false;
  const report = await scan(t, { "package.json": { name: "app", dependencies: { "helper-lib": "2.3.0" } } }, snapshot);
  assert.deepEqual(counts(report), [1, 0, 0]);
  const local = await scan(t, { "bom.json": cdx }, snapshot);
  assert.equal(local.summary.WARN, 1);
  assert.equal(local.findings.at(-1).declared, "MIT");
});
test("every bundled registry record resolves and respects its snapshot drift flag", async t => {
  const path = new URL("../data/fallback-index.json", import.meta.url);
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(snapshot.packages.length > 0);
  const components = snapshot.packages.map((p, i) => ({
    "bom-ref": "ref:" + i, type: "library", name: p.name, version: p.version,
    purl: "pkg:" + (p.ecosystem === "go" ? "golang" : p.ecosystem) + "/" +
      p.name.split("/").map(encodeURIComponent).join("/") + "@" + encodeURIComponent(p.version)
  }));
  const bom = { ...cdx, components, dependencies: [{ ref: "root", dependsOn: components.map(c => c["bom-ref"]) }] };
  const report = await scan(t, { "bom.json": bom }, snapshot);
  assert.deepEqual(counts(report), [components.length, 0, snapshot.packages.filter(p => p.license_drift).length]);
  const patched = output(report, "cyclonedx");
  for (const [i, c] of patched.components.entries()) {
    assert.ok(!c.licenses?.some(l => l.expression));
    assert.ok(c.properties.some(p => p.name === "mitnc:upstream-license" &&
      p.value === snapshot.packages[i].actual_license));
  }
});
test("URL index read from local ephemeral HTTP server and schema-compatible summary ignored", async t => {
  const server = createServer((req, res) => res.end(JSON.stringify(index)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const opts = setup(t, rust);
  const report = await audit({ ...opts, index: "http://127.0.0.1:" + server.address().port + "/snapshot.json" });
  assert.equal(report.index.packages, 6);
  assert.deepEqual(counts(report), [0, 1, 0]);
});
test("Git dependencies match verified repositories independently of local aliases", async t => {
  const repo = "https://github.com/sample/direct.git";
  const report = await scan(t, {
    "package.json": { name: "app", dependencies: { alias: "github:sample/direct#main", ordinary: "https://notgithub.com/sample/direct" } },
    "requirements.txt": "another-name @ git+" + repo + "@main\n",
    "Cargo.toml": '[package]\nname="ledger"\n[dependencies]\nprivate-crate={git="' + repo + '"}\n'
  });
  assert.deepEqual(counts(report), [3, 0, 0]);
  for (const item of report.findings) {
    assert.equal(item.scope, "direct");
    assert.match(item.evidence, /verified repository/);
    assert.equal(item.repo, "sample/direct");
  }
});
test("installed license is not assigned to a different locked release", async t => {
  const files = structuredClone(npm);
  files["node_modules/drifted-pkg/package.json"].version = "2.0.0";
  const report = await audit({ ...setup(t, files), scanNodeModules: true });
  assert.equal(report.findings.at(-1).version, "2.0.0");
  assert.equal(report.components.find(p => p.version === "1.4.0").matched, false);
});
test("thresholds are inclusive and never hide drift", async t => {
  const report = await scan(t, rust);
  assert.deepEqual(["none", "critical", "high", "warn"].map(s => exitCode(report, s)), [0, 0, 2, 2]);
  const clean = await scan(t, negative);
  assert.equal(exitCode(clean, "warn"), 0);
  assert.equal(exitCode({ ...report, findings: [{ severity: "WARN" }] }, "high"), 0);
});
test("CLI writes JSON and SARIF before returning policy status, quiet and help work", t => {
  const opts = setup(t, npm);
  const out = join(opts.path, "report.json");
  const sarif = join(opts.path, "report.sarif");
  const result = cli(opts, "--scan-node-modules", "--format", "json", "--out", out,
    "--sarif-out", sarif, "--fail-on", "critical");
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(JSON.parse(readFileSync(out)).findings.length, 4);
  assert.equal(JSON.parse(readFileSync(sarif)).runs[0].results.length, 4);
  assert.equal(cli(opts, "--quiet").stdout, "");
  assert.equal(cli(opts).status, 0);
  assert.match(cli(opts, "-v").stdout, /^\d+\.\d+\.\d+/);
  assert.match(cli(opts, "-h").stdout, /--scan-venv/);
});
test("CLI --sbom selects a single file, regardless of filename or surrounding project", t => {
  const opts = setup(t, { ...npm, "external.json": cdx });
  const result = cli(opts, "--sbom", join(opts.path, "external.json"), "--format", "cyclonedx");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).components[1].licenses, cdx.components[1].licenses);
});
test("malformed inputs, missing index and bad options return 1, not a silent pass", t => {
  const opts = setup(t, { "package.json": "{" });
  for (const args of [[], ["--bad-option"], ["--format", "pdf"], ["--fail-on", "major"],
    ["--index", join(opts.path, "missing")], ["--sbom", opts.index]]) {
    const result = cli(opts, ...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^mitnc-audit: /);
  }
});
test("composite metadata and example workflow use the supported action interface", () => {
  const action = parse(readFileSync("../action.yml", "utf8"));
  assert.equal(action.runs.using, "composite");
  assert.deepEqual(Object.keys(action.inputs), ["path", "fail-on", "upload-sarif", "comment-pr", "sbom-file", "index-path"]);
  const example = parse(readFileSync("../.github/workflows/mitnc-audit-example.yml", "utf8"));
  assert.equal(example.jobs.audit.steps[1].uses, "./");
  for (const step of action.runs.steps.filter(s => s.run)) {
    assert.equal(spawnSync("bash", ["-n", "-c", step.run]).status, 0);
  }
});
