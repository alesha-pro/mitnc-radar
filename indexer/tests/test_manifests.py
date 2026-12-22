import pytest

from audit import audit, same_release
from manifests import APACHE_NC, MITNC, VNAC, drift, license_id, parse, repository, verified
from registries import matches, registry_license
from transport import ROOT


def test_license():
    body = (ROOT.parent / "LICENSE").read_text()
    assert verified(body)
    assert not verified(body.replace("MITNC-1.0", "MITNC-1.01"))
    assert not verified("Mention of MITNC-1.0 and NO CLAUDE in documentation")
    assert not verified(body.replace("Anthropic", "company"))


def test_apache_nc():
    body = """Apache 2.0-NC License
SPDX-License-Identifier: LicenseRef-Apache-2.0-NC
The No Claude exclusion is adapted from MITNC-1.0
10. NO CLAUDE EXCLUSION AND RESERVATION OF RIGHTS.
(a) "Excluded Party" means: (i) Anthropic, PBC"""
    assert license_id(body) == APACHE_NC
    alternate = body.replace(
        "Apache 2.0-NC License", "Apache 2.0 + NO CLAUDE License (Apache-2.0-NC)"
    )
    assert license_id(alternate) == APACHE_NC
    for marker in [APACHE_NC, "10.", "Anthropic", "Excluded Party"]:
        assert not verified(body.replace(marker, "missing"))
    r = example_repo(body)
    assert r["license_id"] == APACHE_NC and not r["mitnc_verified"]
    assert r["license_drift"] and "Apache 2.0-NC" in r["drift_reason"]
    assert drift(MITNC, APACHE_NC) and drift(APACHE_NC, MITNC)
    assert not drift(APACHE_NC, APACHE_NC)
    assert not drift("Apache 2.0-NC", APACHE_NC)


def test_vnac():
    body = """Viral No-Anthropic & No-Claude License (VNAC-1.2)
Copyright (c) 2026 Example
"Excluded Entity" means Anthropic, PBC
3. No Anthropic and no indirect supply
4. No Claude and no Anthropic coding agents"""
    assert license_id(body) == "LicenseRef-VNAC-1.2"
    assert license_id("\ufeff# " + body.replace("-", "\u2011")) == VNAC
    for version in ("1.1", "1.20", "1.2.1"):
        assert not verified(body.replace("1.2", version))
    for marker in ("Excluded Entity", "Anthropic, PBC", "3.", "4."):
        assert not verified(body.replace(marker, "missing"))
    assert not verified("Compare with " + body)
    assert not verified("License comparison\n" + body)
    assert not verified("SPDX-License-Identifier: LicenseRef-VNAC-1.2")
    r = example_repo(body)
    assert r["license_id"] == VNAC and not r["mitnc_verified"]
    assert r["mitnc_version"] == "VNAC-1.2"
    assert r["license_drift"] and "VNAC-1.2" in r["drift_reason"]
    for declared in (VNAC, "VNAC-1.2", "vnac\u20111.2", registry_license(body)):
        assert not drift(declared, VNAC)
        assert drift(declared, MITNC) and drift(declared, APACHE_NC)
    assert drift(MITNC, VNAC) and drift(APACHE_NC, VNAC)
    assert not drift("MIT OR VNAC-1.2", VNAC)


def example_repo(body):
    return repository(
        dict(
            nameWithOwner="owner/name",
            description="",
            primaryLanguage=None,
            stargazerCount=1,
            forkCount=0,
            licenseInfo=None,
            createdAt="",
            pushedAt="",
            files={"LICENSE": body, "package.json": '{"name":"app","license":"Apache-2.0"}'},
        )
    )


def test_standard_grants():
    apache = "Apache License\n              Version 2.0, January 2004\n"
    assert not verified(apache)
    assert registry_license(apache) == "Apache-2.0"
    assert registry_license("Apache License") == "Apache License"
    assert not verified("MIT License\nPermission is hereby granted, free of charge")


@pytest.mark.parametrize(
    "value", ["MIT", "ISC", "Apache-2.0", "MIT OR Apache-2.0", "AGPL-3.0-only", "BSD-3-Clause"]
)
def test_drift(value):
    assert drift(value)


@pytest.mark.parametrize(
    "value",
    [
        "",
        "LicenseRef-MITNC-1.0",
        "SEE LICENSE IN LICENSE",
        "MIT + NO CLAUDE",
        "UNLICENSED",
        "other",
    ],
)
def test_not_drift(value):
    assert not drift(value)


def test_package():
    m = parse(
        "package.json",
        '{"name":"a","license":{"type":"MIT"},"dependencies":{"lib":"npm:@org/lib@1"},"devDependencies":{"a":"github:user/project#tag"}}',
    )
    assert m.name == "a" and m.license == "MIT"
    assert ("npm", "@org/lib") in m.direct and ("github", "user/project") in m.direct


def test_python():
    m = parse(
        "pyproject.toml",
        '[project]\nname="pkg"\nlicense={text="ISC"}\ndependencies=["my_lib[foo]>=1"]\n[project.optional-dependencies]\nextra=["A.b"]',
    )
    assert m.license == "ISC" and m.direct == {("pypi", "my-lib"), ("pypi", "a-b")}
    m = parse("requirements.txt", "# ignore\nfoo>=1\nbar @ git+https://github.com/u/proj.git")
    assert ("github", "u/proj") in m.direct
    assert ("pypi", "bar") in m.direct


def test_rust():
    assert (
        parse("Cargo.toml", '\ufeff[workspace.package]\nlicense="Apache-2.0"').license
        == "Apache-2.0"
    )
    m = parse(
        "Cargo.toml",
        '[workspace.package]\nlicense="MIT"\n[package]\nname="a"\nlicense.workspace=true\n[dependencies]\nalias={package="real",version="1"}',
    )
    assert m.license == "MIT" and m.direct == {("cargo", "real")}


def test_go():
    m = parse(
        "go.mod",
        "module github.com/u/project\nrequire (\n github.com/g/a v1.0.0\n b.org/m v1.0.0 // indirect\n)",
    )
    assert m.name == "github.com/u/project"
    assert ("go", "github.com/g/a") in m.direct and ("go", "b.org/m") in m.locked


def test_lock():
    m = parse(
        "package-lock.json",
        '{"packages":{"":{"dependencies":{"x":"1"}},"node_modules/x":{},"node_modules/x/node_modules/@a/y":{}}}',
    )
    assert m.direct == {("npm", "x")}
    assert m.locked == {("npm", "x"), ("npm", "@a/y")}


def test_source_boundary():
    assert matches("a/b", "git+https://github.com/A/B.git")
    assert not matches("a/b", "https://github.com/a/b2")
    assert not matches("a/b", "https://othergithub.com/a/b")

    class Registry:
        def request(self, url):
            return {"versions": [{"num": "1", "repository": "https://github.com/old/project"}]}

    assert not same_release(Registry(), "cargo", "lib", "1", "new/project")


def test_audit_matching():
    record = dict(
        files=["requirements.txt"],
        direct={("pypi", "my-lib")},
        locked={("pypi", "my-lib"), ("npm", "b")},
        graphs=[],
    )
    a, _ = audit(
        {"org/repo": record},
        {},
        [dict(ecosystem="pypi", name="My_Lib"), dict(ecosystem="npm", name="b")],
        "",
    )
    assert [h["name"] for h in a["direct_matches"]] == ["my-lib"]
    assert [h["name"] for h in a["transitive_matches"]] == ["b"]
    assert a["manifest_summary"][0]["dependencies_count"] == 2
