import { basename } from "node:path";

export const ID = "LicenseRef-MITNC-1.0";
export const APACHE = "LicenseRef-Apache-2.0-NC";
export const VNAC = "LicenseRef-VNAC-1.2";
const vnacTitle = /^(?:#{1,6} )?viral no-anthropic & no-claude license \(vnac-1\.2\)$/i;
const vnacId = /^(?:licenseref-)?vnac-1\.2$/i;
const apacheId = /(?:^|[^a-z0-9._-])(?:licenseref-)?apache[ -]2\.0-nc(?![a-z0-9_-]|\.[a-z0-9])/i;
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
export function identify(value: string) {
  const text = normalize(value);
  // The VNAC template has a versioned heading but no SPDX header.
  if (/vnac-1\.2/i.test(text)) {
    const first = value.trimStart().split(/\r?\n/, 1)[0]!;
    if (vnacTitle.test(normalize(first))) return VNAC;
    const header = value.match(/^[ \t]*SPDX-License-Identifier:[ \t]*(.+)$/im)?.[1];
    const expression = (header ?? value).trimEnd().replace(/\*\/$/, "").replace(/[()]/g, " ");
    const ids = normalize(expression).split(/ (?:AND|OR|WITH) /);
    if (ids.some(id => vnacId.test(id)) && ids.every(id => /^[a-z0-9.:+-]+$/i.test(id))) return VNAC;
  }
  // Apache's preamble credits MITNC-1.0. Resolve the more specific evidence first.
  if (apacheId.test(text) || (/\b10\. no claude exclusion and reservation of rights\b/i.test(text) &&
    /\banthropic,? pbc\b/i.test(text) && /\bexcluded party\b/i.test(text))) return APACHE;
  if (licenseId.test(text) || title.test(text) || exclusion.test(text) ||
    /\bexcluded party\b.{0,90}\bmeans\b.{0,180}\banthropic,? pbc\b/i.test(text) ||
    (/\bexcluded part(?:y|ies)\b/i.test(text) && /\banthropic,? pbc\b/i.test(text) &&
      /\b(?:section 2|no license|no rights|excluded uses|reservation of rights)\b/i.test(text))) return ID;
}

export function isMITNC(value: string): boolean {
  return identify(value) === ID;
}

export function detectLicense(path: string, body: string): boolean {
  return isLicenseFile(path) && !!identify(body);
}
