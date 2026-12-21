import { basename } from "node:path";

export const ID = "LicenseRef-MITNC-1.0";
const licenseId = /(?:^|[^a-z0-9._-])(?:licenseref-)?mitnc\s*-\s*1\.0(?![a-z0-9_-]|\.[a-z0-9])/i;
const title = /\bmit\s*[+-]\s*no[ -]+claude\b/i;
const exclusion = /\bno[ -]claude exclusion\b/i;

function normalize(text: string): string {
  return text.normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ").trim();
}

export function isLicenseFile(path: string): boolean {
  return /^(?:licen[cs]e|copying|notice)(?:$|[-_. ].*)/i.test(basename(path)) &&
    !/\.(?:[cm]?[jt]sx?|py|rs|go|java|map|css|svg|png)$/i.test(path);
}

/** Structured declarations are evidence; prose and source examples are not. */
export function isMITNC(value: string): boolean {
  const text = normalize(value);
  return licenseId.test(text) || title.test(text) || exclusion.test(text) ||
    /\bexcluded party\b.{0,90}\bmeans\b.{0,180}\banthropic,? pbc\b/i.test(text);
}

export function detectLicense(path: string, body: string): boolean {
  if (!isLicenseFile(path)) return false;
  const text = normalize(body);
  return isMITNC(text) || (/\bexcluded part(?:y|ies)\b/i.test(text) &&
    /\banthropic,? pbc\b/i.test(text) && /\b(?:section 2|no license|no rights|excluded uses|reservation of rights)\b/i.test(text));
}
