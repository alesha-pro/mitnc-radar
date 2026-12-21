import { readFileSync, writeFileSync } from "node:fs";

const snapshot = JSON.parse(readFileSync(new URL("../../data/snapshot.json", import.meta.url), "utf8"));
if (!snapshot.generated_at || !Array.isArray(snapshot.packages) || !Array.isArray(snapshot.repos))
  throw new Error("Expected a complete snapshot per SCHEMA.md");
const packages = snapshot.packages
  .filter(pkg => pkg.actual_license === "LicenseRef-MITNC-1.0")
  .map(({ ecosystem, name, version, repo, declared_license, actual_license, license_drift }) =>
    ({ ecosystem, name, version, repo, declared_license, actual_license, license_drift }));
if (!packages.length) throw new Error("No verified packages; refusing to replace the offline index");
const linked = new Set(packages.map(pkg => pkg.repo));
const repos = snapshot.repos.filter(repo => linked.has(repo.full_name) && repo.mitnc_verified)
  .map(({ full_name, mitnc_verified, mitnc_version, manifest_license_declared, license_drift }) =>
    ({ full_name, mitnc_verified, mitnc_version, manifest_license_declared, license_drift }));
const compact = { generated_at: snapshot.generated_at, repos, packages };
writeFileSync(new URL("../data/fallback-index.json", import.meta.url), JSON.stringify(compact, null, 2) + "\n");
console.log("Offline index: " + packages.length + " packages from " + repos.length + " verified repositories");
