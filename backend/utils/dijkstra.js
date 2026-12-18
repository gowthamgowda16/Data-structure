function dijkstra(graph, locations, source, destination, closedRoads = new Set()) {
  const dist = {};
  const prev = {};
  const visitedOrder = [];
  const settled = {};

  Object.keys(graph).forEach(n => { dist[n] = Infinity; });
  dist[source] = 0;

  function roadKey(a,b){ return [a,b].sort().join('|'); }

  while (true) {
    let current = null;
    let best = Infinity;

    Object.keys(dist).forEach(n => {
      if (!settled[n] && dist[n] < best) {
        best = dist[n];
        current = n;
      }
    });

    if (current === null) break;
    settled[current] = true;
    visitedOrder.push({ node: current, dist: dist[current] });

    if (current === destination) break;

    (graph[current] || []).forEach(edge => {
      if (settled[edge.to]) return;
      if (closedRoads.has(roadKey(current, edge.to))) return;
      const alt = dist[current] + edge.w;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        prev[edge.to] = current;
      }
    });
  }

  if (dist[destination] === Infinity) return null;

  const path = [];
  let node = destination;
  while (node) {
    path.unshift(node);
    node = prev[node];
  }

  return {
    path,
    distance: dist[destination],
    visited: visitedOrder,
    hops: path.length - 1
  };
}

module.exports = { dijkstra };
