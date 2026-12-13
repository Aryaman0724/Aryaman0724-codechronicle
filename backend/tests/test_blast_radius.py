from app.graph.blast_radius import Edge, simulate_blast_radius


def test_blast_radius_respects_max_depth_and_handles_cycles():
    edges = [
        Edge("a", "origin", "calls"),
        Edge("b", "a", "calls"),
        Edge("origin", "b", "calls"),  # cycle back to origin
        Edge("c", "b", "calls"),
    ]
    waves_depth_2 = simulate_blast_radius(edges, "origin", max_depth=2)
    assert waves_depth_2 == {1: ["a"], 2: ["b"]}
    assert "c" not in waves_depth_2.get(2, [])
