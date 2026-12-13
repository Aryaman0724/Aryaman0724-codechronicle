from datetime import datetime
from pathlib import Path
from app.graph.blast_radius import Edge
from app.graph.forensics import CommitRecord, build_doomsday_report, rank_crime_scene_commits
from app.parser.python_ast import parse_python_file
from app.search.chunk_search import build_structure_chunks


def test_build_structure_chunks_from_sample():
    sample = Path(__file__).resolve().parent / "sample_service.py"
    symbols, _ = parse_python_file(sample)
    chunks = build_structure_chunks(sample, "tests/sample_service.py", symbols, commit_sha="abc1234")
    names = [c.symbol_name for c in chunks]
    assert "PaymentProcessor" in names
    assert "helper_ping" in names
    for ch in chunks:
        assert ch.start_line >= 1
        assert ch.end_line >= ch.start_line


def test_doomsday_and_crime_scene_ordering():
    edges = [
        Edge("a", "origin", "calls"),
        Edge("b", "a", "calls"),
    ]
    report = build_doomsday_report(edges, "origin", churn_by_node={"a": 10, "b": 50}, max_depth=2)
    assert report["total_impacted"] == 2
    assert report["waves"][0]["wave"] == 1
    assert report["waves"][1]["wave"] == 2

    commits = [
        CommitRecord("c1", "dev1", datetime(2026, 10, 1), "app.py", 2, 1),
        CommitRecord("c2", "dev2", datetime(2026, 10, 5), "app.py", 40, 20),
    ]
    ranked = rank_crime_scene_commits(commits, "app.py")
    assert ranked[0]["sha"] == "c2"
    assert ranked[0]["churn"] == 60
