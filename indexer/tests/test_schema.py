import json

import pytest

from manifests import VNAC
from outputs import clean, validate
from transport import ROOT


def read_feeds():
    return [
        json.loads((ROOT.parent / "data" / name).read_text())
        for name in ("snapshot.json", "supply-chain-graph.json")
    ]


def test_live_schema():
    snapshot, graph = read_feeds()
    validate(snapshot, graph)
    ev = json.loads((ROOT / "evidence.json").read_text())
    assert ev["generated_at"] == snapshot["generated_at"]
    assert ev == clean(ev)
    assert len(ev["anthropics"]) == snapshot["anthropics_audit"]["repos_scanned"]
    for r in snapshot["repos"]:
        src = ev["sources"][r["full_name"]]
        assert len(src["commit"]) in (40, 64) and int(src["commit"], 16) > 0
        assert len(src["sha256"][r["mitnc_file"]]) == 64
    assert graph["edges"]


def test_corrupted_total_rejected():
    snapshot, graph = read_feeds()
    snapshot["summary"]["total_stars"] += 1
    with pytest.raises(ValueError, match="Inconsistent totals"):
        validate(snapshot, graph)


def test_legacy_mitnc_records_are_readable():
    snapshot, graph = read_feeds()
    for repo in snapshot["repos"]:
        if repo["mitnc_verified"]:
            repo.pop("license_id", None)
    validate(snapshot, graph)


def test_vnac_verification():
    snapshot, graph = read_feeds()
    repo = next(r for r in snapshot["repos"] if not r["packages"])
    repo.update(license_id=VNAC, mitnc_version="VNAC-1.2", mitnc_verified=False)
    validate(snapshot, graph)
    repo["mitnc_verified"] = True
    with pytest.raises(ValueError, match="Invalid verification"):
        validate(snapshot, graph)


def test_upstream_family_must_match_package():
    snapshot, graph = read_feeds()
    snapshot["packages"][0]["actual_license"] = "Apache-2.0"
    with pytest.raises(ValueError, match="Unlinked package"):
        validate(snapshot, graph)


def test_missing_field_rejected():
    snapshot, graph = read_feeds()
    del graph["nodes"][0]["url"]
    with pytest.raises(ValueError, match="Unexpected fields"):
        validate(snapshot, graph)


def test_edge_evidence():
    snapshot, graph = read_feeds()
    ev = json.loads((ROOT / "evidence.json").read_text())
    for e in graph["edges"]:
        name = e["source"].split(":", 1)[1]
        expected = "direct" if e["relation"] == "depends_on" else "indirect"
        samples = ev["dependents"][e["target"]]["samples"]
        assert any(
            n == name and kind == expected and version and source
            for n, version, kind, source in samples
        )
    for p in snapshot["packages"]:
        counts = ev["dependents"][p["ecosystem"] + ":" + p["name"]]["counts"]
        assert p["direct_dependents"] == counts.get("directDependentCount")
        assert p["transitive_dependents"] == counts.get("indirectDependentCount")
