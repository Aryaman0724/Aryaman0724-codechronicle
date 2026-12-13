from collections import deque
from dataclasses import dataclass


@dataclass(frozen=True)
class Edge:
    source: str  # dependent (caller / importer)
    target: str  # dependency (callee / imported module)
    edge_type: str = "imports"


def simulate_blast_radius(edges: list[Edge], origin_id: str, max_depth: int = 3) -> dict[int, list[str]]:
    """Return {wave_depth: [impacted_node_ids]} for nodes that depend on origin_id."""
    if max_depth < 1:
        return {}

    # Build reverse adjacency map: target -> list of sources that depend on target
    dependents_of: dict[str, list[str]] = {}
    for edge in edges:
        dependents_of.setdefault(edge.target, []).append(edge.source)

    visited: set[str] = {origin_id}
    queue: deque[tuple[str, int]] = deque([(origin_id, 0)])
    waves: dict[int, list[str]] = {}

    while queue:
        current_id, depth = queue.popleft()
        if depth >= max_depth:
            continue

        next_depth = depth + 1
        for dep_id in dependents_of.get(current_id, []):
            if dep_id not in visited:
                visited.add(dep_id)
                waves.setdefault(next_depth, []).append(dep_id)
                queue.append((dep_id, next_depth))

    return waves


if __name__ == "__main__":
    sample_edges = [
        Edge("payment.run", "billing.charge_customer", "calls"),
        Edge("checkout_route", "payment.run", "calls"),
        Edge("billing.charge_customer", "checkout_route", "calls"),  # cycle!
        Edge("mobile_api", "checkout_route", "calls"),
    ]
    print("Waves:", simulate_blast_radius(sample_edges, "billing.charge_customer", max_depth=3))
