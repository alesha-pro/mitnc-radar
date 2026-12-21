import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Materialize real filenames only in a disposable directory. Auditing this
// repository must not count its regression samples as production dependencies.
export const ID = "LicenseRef-MITNC-1.0";
export const index = {
  generated_at: "2026-12-21T00:00:00Z",
  summary: { total_repos_indexed: 1, published_packages_count: 6 },
  repos: [{ full_name: "sample/direct", mitnc_verified: true, mitnc_version: "MITNC-1.0",
    manifest_license_declared: ID, license_drift: false, ecosystems: ["npm"], packages: ["@demo/direct"] }],
  packages: [
    ["npm", "@demo/direct", "1.0.0", "sample/direct"],
    ["npm", "helper-lib", "2.3.0", "sample/helper"],
    ["pypi", "drift-utils", "1.2.1", "sample/python"],
    ["pypi", "direct-py", "6.1.0", "sample/py"],
    ["cargo", "flow-helper", "0.2.0", "sample/rust"],
    ["go", "github.com/example/review", "v1.2.3", "example/review"]
  ].map(([ecosystem, name, version, repo]) => ({
    ecosystem, name, version, repo, actual_license: ID, declared_license: ID, license_drift: false
  })),
  anthropics_audit: { repos_scanned: 0, direct_matches: [], transitive_matches: [], manifest_summary: [] }
};

export function project(files, snapshot = index) {
  const dir = mkdtempSync(join(tmpdir(), "mitnc audit-"));
  for (const [path, value] of Object.entries({ "snapshot.json": snapshot, ...files })) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  }
  return { path: dir, index: join(dir, "snapshot.json") };
}

const app = { name: "my-enterprise-app", version: "1.0.0", license: "MIT",
  dependencies: { "@demo/direct": "1.0.0", "sdk-wrapper": "^3.0.0", "drifted-pkg": "1.4.0" } };
export const npm = {
  "package.json": app,
  "package-lock.json": {
    name: app.name, lockfileVersion: 3,
    packages: {
      "": app, "node_modules/@demo/direct": { version: "1.0.0", license: ID },
      "node_modules/sdk-wrapper": { version: "3.1.0", dependencies: { "helper-lib": "^2" } },
      "node_modules/helper-lib": { version: "2.3.0" },
      "node_modules/drifted-pkg": { version: "1.4.0", license: "MIT" }
    }
  },
  "node_modules/drifted-pkg/package.json": { name: "drifted-pkg", version: "1.4.0", license: "MIT" },
  "node_modules/drifted-pkg/LICENSE": "MIT + NO CLAUDE License (MITNC-1.0)\nSPDX-License-Identifier: " + ID
};

export const python = {
  "pyproject.toml": '[project]\nname = "metrics-app"\nversion = "1.0.0"\ndependencies = ["py-sdk>=2"]\n',
  "requirements.txt": "direct-py[cli]==6.1.0 ; python_version >= '3.12'\n# no network\n",
  "uv.lock": `version = 1
[[package]]
name = "metrics-app"
version = "1.0.0"
source = { editable = "." }
dependencies = [{ name = "py-sdk" }]
[[package]]
name = "py-sdk"
version = "2.3.1"
dependencies = [{ name = "drift_utils" }]
[[package]]
name = "Drift.Utils"
version = "1.2.1"
`,
  ".venv/lib/python3.13/site-packages/local_lib-2.1.dist-info/METADATA":
    "Metadata-Version: 2.4\nName: local-lib\nVersion: 2.1\nLicense-Expression: MIT\n\nBody",
  ".venv/lib/python3.13/site-packages/local_lib-2.1.dist-info/licenses/LICENSE.txt": ID
};
export const rust = {
  "Cargo.toml": '[package]\nname = "ledger"\nversion = "0.1.0"\n[dependencies]\nsdk = "1"\n',
  "Cargo.lock": `version = 4
[[package]]
name = "ledger"
version = "0.1.0"
dependencies = ["sdk"]
[[package]]
name = "sdk"
version = "1.1.0"
source = "registry+https://example.invalid/index"
dependencies = ["flow-helper 0.2.0"]
[[package]]
name = "flow-helper"
version = "0.2.0"
source = "registry+https://example.invalid/index"
`
};
export const golang = {
  "go.mod": "module example.net/service\n\ngo 1.22\nrequire (\n github.com/example/review v1.2.3\n example.net/x v1.0.0 // indirect\n)\n",
  "go.sum": "github.com/example/review v1.2.3 h1:AA==\ngithub.com/example/review v1.2.3/go.mod h1:AA==\n"
};
export const cdx = {
  bomFormat: "CycloneDX", specVersion: "1.5", version: 2,
  metadata: { component: { type: "application", name: "payments", "bom-ref": "root" } },
  components: [
    { type: "library", "bom-ref": "sdk", name: "sdk-wrapper", version: "3.1.0", licenses: [{ license: { id: "MIT" } }] },
    { type: "library", "bom-ref": "helper", name: "helper-lib", version: "2.3.0", purl: "pkg:npm/helper-lib@2.3.0",
      licenses: [{ license: { id: "MIT" } }], properties: [{ name: "team", value: "payments" }] },
    { type: "library", "bom-ref": "direct", name: "direct", group: "@demo", purl: "pkg:npm/%40demo/direct@1.0.0",
      licenses: [{ expression: ID }] }
  ],
  dependencies: [{ ref: "root", dependsOn: ["sdk", "direct"] }, { ref: "sdk", dependsOn: ["helper"] }]
};
export const spdx = {
  spdxVersion: "SPDX-2.3", SPDXID: "SPDXRef-DOCUMENT", name: "billing",
  documentDescribes: ["SPDXRef-app"],
  packages: [
    { name: "billing", SPDXID: "SPDXRef-app", licenseDeclared: "Apache-2.0" },
    { name: "py-sdk", SPDXID: "SPDXRef-sdk", licenseDeclared: "MIT" },
    { name: "drift-utils", SPDXID: "SPDXRef-lib", versionInfo: "1.2.1",
      licenseConcluded: "NOASSERTION", licenseDeclared: "NOASSERTION",
      externalRefs: [{ referenceCategory: "PACKAGE-MANAGER", referenceType: "purl",
        referenceLocator: "pkg:pypi/drift-utils@1.2.1" }] },
    { name: "local", SPDXID: "SPDXRef-local", licenseDeclared: ID }
  ],
  relationships: [
    { spdxElementId: "SPDXRef-app", relationshipType: "DEPENDS_ON", relatedSpdxElement: "SPDXRef-sdk" },
    { spdxElementId: "SPDXRef-lib", relationshipType: "RUNTIME_DEPENDENCY_OF", relatedSpdxElement: "SPDXRef-sdk" },
    { spdxElementId: "SPDXRef-app", relationshipType: "DEPENDS_ON", relatedSpdxElement: "SPDXRef-local" }
  ]
};
export const negative = {
  "package.json": { name: "ordinary", license: "MIT" },
  "LICENSE": "MIT License\nPermission is hereby granted, free of charge, to any person obtaining a copy.",
  "vendor/a/COPYING": "SPDX-License-Identifier: MIT-0\nMIT No Attribution",
  "vendor/b/LICENSE-APACHE": "Apache License\nVersion 2.0, January 2004\nSPDX-License-Identifier: Apache-2.0",
  "vendor/c/LICENSE.md": "BSD-3-Clause\nRedistribution and use in source and binary forms",
  "README.md": "Detecting LicenseRef-MITNC-1.0, NO CLAUDE EXCLUSION and MIT + NO CLAUDE.\nSPDX-License-Identifier: " + ID,
  "docs/guide.txt": "LicenseRef-MITNC-1.0",
  "example.ts": 'const example = "SPDX-License-Identifier: LicenseRef-MITNC-1.0";\n'
};
