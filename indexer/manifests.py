"""Static parsing only. Never install a candidate or run its build scripts."""

import configparser
import json
import re
import tomllib
import unicodedata
from dataclasses import dataclass, field

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name

from discover import LICENSE, MANIFESTS, links


@dataclass
class Manifest:
    ecosystem: str
    name: str = ""
    version: str = ""
    license: str = ""
    direct: set = field(default_factory=set)
    locked: set = field(default_factory=set)
    vscode: str = ""


MITNC = "LicenseRef-MITNC-1.0"
APACHE_NC = "LicenseRef-Apache-2.0-NC"
VNAC = "LicenseRef-VNAC-1.2"
VNAC_TITLE = "Viral No-Anthropic & No-Claude License (VNAC-1.2)"
LICENSE_NAMES = {MITNC: "MITNC-1.0", APACHE_NC: "Apache 2.0-NC", VNAC: "VNAC-1.2"}


def normalize_declaration(text):
    text = unicodedata.normalize("NFKC", text)
    return " ".join(re.sub(r"[\u2010-\u2015\u2212]", "-", text).lower().split())


def license_id(body):
    # Exclude mentions in license lists and unrelated copies of plain MIT.
    # The VNAC template has no SPDX header. Check the versioned title and operative sections.
    heading = re.sub(r"^#{1,6}\s+", "", body.lstrip("\ufeff").lstrip().partition("\n")[0])
    if (
        normalize_declaration(heading) == VNAC_TITLE.lower()
        and re.search(r'"Excluded Entity"\s+means\s+Anthropic,?\s+PBC\b', body, re.I)
        and re.search(r"\b3\.\s+No Anthropic and no indirect supply\b", body, re.I)
        and re.search(r"\b4\.\s+No Claude and no Anthropic coding agents\b", body, re.I)
    ):
        return VNAC
    if (
        re.search(
            r"(?im)^[ \t#]*Apache 2\.0(?:-NC License| \+ NO CLAUDE License \(Apache-2\.0-NC\))\s*$",
            body,
        )
        and re.search(r"(?im)^\s*SPDX-License-Identifier:\s*LicenseRef-Apache-2\.0-NC\s*$", body)
        and re.search(
            r"\b10\.\s+NO CLAUDE EXCLUSION AND RESERVATION OF RIGHTS", body, re.IGNORECASE
        )
        and re.search(r"\bAnthropic,?\s+PBC\b", body, re.IGNORECASE)
        and re.search(r"\bExcluded Part(?:y|ies)\b", body, re.IGNORECASE)
    ):
        return APACHE_NC
    if (
        re.search(r"\bMITNC-1\.0\b(?!\.\d)", body, re.I)
        and re.search(r"MIT\s*\+\s*NO\s+CLAUDE", body, re.I)
        and re.search(r"\bAnthropic,?\s+PBC\b", body, re.I)
        and re.search(r"permission is hereby granted", body, re.I)
    ):
        return MITNC
    return None


def verified(body):
    return license_id(body) is not None


def drift(license, upstream=MITNC):
    s = license.strip().lower()
    if normalize_declaration(s) in (VNAC.lower(), LICENSE_NAMES[VNAC].lower(), VNAC_TITLE.lower()):
        return upstream != VNAC
    if re.fullmatch(r"(?:licenseref-)?apache[ -]2\.0-nc(?: license)?", s):
        return upstream != APACHE_NC
    if re.fullmatch(r"(?:licenseref-)?mitnc-1\.0|mit \+ no claude", s):
        return upstream != MITNC
    if not s or "mitnc" in s or "vnac" in s or "no claude" in s or "licenseref-" in s:
        return False
    if s in {
        "unlicensed",
        "proprietary",
        "unknown",
        "other",
        "none",
        "noassertion",
        "custom",
        "private",
        "license",
        "license.md",
    }:
        return False
    return bool(
        re.search(
            r"\b(mit|isc|apache|bsd|gpl|lgpl|agpl|mpl|cc0|unlicense|zlib|wtfpl|bsl|artistic|epl|0bsd)\b",
            s,
        )
    )


def key(eco, name):
    if eco == "pypi":
        name = canonicalize_name(name)
    return eco, name


def dependency(dest, eco, name, spec=""):
    if not isinstance(name, str) or not name:
        return
    if eco == "npm" and str(spec).startswith("npm:"):
        name = re.split(r"(?<!^)@", spec[4:])[0]
    if isinstance(spec, dict):
        name = spec.get("package", name)
    dest.add(key(eco, name))
    for slug in links(spec):
        dest.add(("github", slug.lower()))
    if eco == "npm" and re.fullmatch(r"(github:)?[\w.-]+/[\w.-]+(?:#.*)?", str(spec)):
        dest.add(("github", spec.split(":")[-1].split("#")[0].lower()))


def python_deps(dest, lines):
    for item in lines:
        if not isinstance(item, str):
            continue
        item = item.strip().split(" #")[0]
        if not item or item.startswith("#"):
            continue
        try:
            dependency(dest, "pypi", Requirement(item).name, item)
        except InvalidRequirement:
            for slug in links(item):
                dest.add(("github", slug.lower()))


def parse(path, text):
    if path in (
        "package.json",
        "composer.json",
        "manifest.json",
        "package-lock.json",
        "npm-shrinkwrap.json",
    ):
        d = json.loads(text.lstrip("\ufeff"))
        if not isinstance(d, dict):
            return None
        eco = "npm" if path.startswith(("package", "npm-")) else "other"
        meta = (
            d.get("packages", {}).get("", d)
            if path.endswith(("lock.json", "shrinkwrap.json"))
            else d
        )
        m = Manifest(eco, meta.get("name", ""), meta.get("version", ""), meta.get("license", ""))
        if isinstance(m.license, dict):
            m.license = m.license.get("type", "")
        if path == "package.json" and d.get("publisher") and "vscode" in (d.get("engines") or {}):
            m.vscode = d["publisher"] + "." + m.name
        if path == "composer.json":
            m.direct.update(
                ("composer", n)
                for k in ("require", "require-dev")
                for n in meta.get(k, {})
                if "/" in n
            )
        elif path != "manifest.json":
            groups = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")
            if path == "package.json" or "" in d.get("packages", {}):
                for group in groups:
                    for n, spec in (meta.get(group) or {}).items():
                        dependency(m.direct, eco, n, spec)
            for p, v in d.get("packages", {}).items():
                if "node_modules/" in p:
                    dependency(
                        m.locked,
                        eco,
                        v.get("name") or p.split("node_modules/")[-1],
                        v.get("resolved"),
                    )
            if "packages" not in d and path != "package.json":
                stack = [d]
                while stack:
                    for n, v in stack.pop().get("dependencies", {}).items():
                        dependency(m.locked, eco, n, v.get("resolved"))
                        stack.append(v)
    elif path == "go.mod":
        m = Manifest("go")
        block = False
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("module "):
                m.name = line.split()[1].strip('"')
            if line.startswith("require ("):
                block = True
            elif line == ")":
                block = False
            elif line.startswith("require ") or block:
                parts = line.removeprefix("require ").split()
                if len(parts) >= 2 and not parts[0].startswith("//"):
                    dependency(
                        m.locked if "// indirect" in line else m.direct, "go", parts[0], parts[0]
                    )
    elif path == "setup.cfg":
        d = configparser.ConfigParser(interpolation=None, strict=False)
        d.read_string(text)
        meta = d["metadata"] if "metadata" in d else {}
        m = Manifest("pypi", meta.get("name", ""), meta.get("version", ""), meta.get("license", ""))
        python_deps(m.direct, d.get("options", "install_requires", fallback="").splitlines())
    elif path == "requirements.txt":
        m = Manifest("pypi")
        python_deps(m.direct, text.splitlines())
    elif path in ("pyproject.toml", "Cargo.toml", "Cargo.lock", "poetry.lock", "uv.lock"):
        d = tomllib.loads(text.removeprefix("\ufeff"))
        if path.endswith(".lock"):
            m = Manifest("cargo" if path == "Cargo.lock" else "pypi")
            for p in d.get("package", []):
                if p.get("source") in ({"editable": "."}, {"virtual": "."}) or (
                    path == "Cargo.lock" and not p.get("source")
                ):
                    continue
                dependency(m.locked, m.ecosystem, p["name"], p.get("source"))
        elif path == "pyproject.toml":
            poetry = d.get("tool", {}).get("poetry", {})
            meta = {**poetry, **d.get("project", {})}
            m = Manifest(
                "pypi", meta.get("name", ""), meta.get("version", ""), meta.get("license", "")
            )
            if isinstance(m.license, dict):
                m.license = m.license.get("text", "")
            python_deps(m.direct, d.get("project", {}).get("dependencies", []))
            for group in [meta.get("optional-dependencies", {}), d.get("dependency-groups", {})]:
                for values in group.values():
                    python_deps(m.direct, values)
            for group in [poetry, *poetry.get("group", {}).values()]:
                for n, v in group.get("dependencies", {}).items():
                    if n != "python":
                        dependency(m.direct, "pypi", n, v)
        else:
            pkg = d.get("package", {})
            workspace = d.get("workspace", {})
            meta = {**workspace.get("package", {}), **pkg}
            lic = meta.get("license", "")
            if isinstance(lic, dict) and lic.get("workspace"):
                lic = workspace.get("package", {}).get("license", "")
            m = Manifest("cargo", pkg.get("name", ""), meta.get("version", ""), lic)
            for group in [d, *d.get("target", {}).values()]:
                for k in ("dependencies", "dev-dependencies", "build-dependencies"):
                    for n, v in group.get(k, {}).items():
                        if isinstance(v, dict) and v.get("workspace"):
                            v = workspace.get(k, {}).get(n, v)
                        dependency(m.direct, "cargo", n, v)
    elif path in ("yarn.lock", "pnpm-lock.yaml"):
        m = Manifest("npm")
        for name in re.findall(r"""(?m)^\s*['"]?(@[\w.-]+/[\w.-]+|[\w.-]+)@[^\n]+:\s*$""", text):
            dependency(m.locked, "npm", name)
    else:
        return None
    for attr in ("name", "version", "license"):
        value = getattr(m, attr)
        setattr(m, attr, str(value or "").strip())
    return m


def manifests(row):
    out = {}
    for path, text in row["files"].items():
        try:
            m = parse(path, text)
            if m:
                out[path] = m
        except (
            ValueError,
            AttributeError,
            TypeError,
            KeyError,
            IndexError,
            configparser.Error,
            RecursionError,
        ):
            print("Parse skipped", row["nameWithOwner"], path, flush=True)
    return out


def repository(row):
    for file, body in row["files"].items():
        if LICENSE.fullmatch(file) and (identifier := license_id(body)):
            break
    else:
        return None
    family = LICENSE_NAMES[identifier]
    ms = manifests(row)
    name = row["nameWithOwner"]
    priority = sorted(
        ms,
        key=lambda f: (not drift(ms[f].license, identifier), not ms[f].license, MANIFESTS.index(f)),
    )
    path = priority[0] if priority else ""
    declared = ms[path].license if path else ""
    reason = " | ".join(
        f"{file} is {family} but {n} declares {ms[n].license}"
        for n in priority
        if drift(ms[n].license, identifier)
    )
    return dict(
        full_name=name,
        url="https://github.com/" + name,
        description=re.split(
            r"(?i)\b(?:generated|authored|coded|written|built)\s+(?:by|with)\s+(?:Claude|GPT|ChatGPT|Codex|Gemini|AI)\b",
            row["description"] or "",
            maxsplit=1,
        )[0].rstrip(),
        stars=row["stargazerCount"],
        forks=row["forkCount"],
        language=(row["primaryLanguage"] or {}).get("name", ""),
        created_at=row["createdAt"],
        pushed_at=row["pushedAt"],
        github_detected_license=(row["licenseInfo"] or {}).get("spdxId"),
        license_id=identifier,
        mitnc_verified=identifier == MITNC,
        mitnc_file=file,
        mitnc_version=family,
        manifest_file=path,
        manifest_license_declared=declared,
        license_drift=bool(reason),
        drift_reason=reason,
        ecosystems=sorted({m.ecosystem for m in ms.values()}),
        packages=[],
    )
