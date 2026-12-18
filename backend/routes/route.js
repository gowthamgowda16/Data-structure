const express = require('express');
const router = express.Router();
const { dijkstra } = require('../utils/dijkstra');
const graphData = require('../data/graph.json');

function buildGraph(edges) {
  const graph = {};
  edges.forEach(e => {
    if (!graph[e[0]]) graph[e[0]] = [];
    if (!graph[e[1]]) graph[e[1]] = [];
    graph[e[0]].push({ to: e[1], w: e[2] });
    graph[e[1]].push({ to: e[0], w: e[2] });
  });
  return graph;
}

const GRAPH = buildGraph(graphData.edges);

router.post('/', (req, res) => {
  const { source, destination, closedRoads = [] } = req.body;
  if (!source || !destination) {
    return res.status(400).json({ error: 'source and destination required' });
  }
  if (source === destination) {
    return res.status(400).json({ error: 'source and destination must be different' });
  }

  const closed = new Set(Array.isArray(closedRoads) ? closedRoads : []);
  const result = dijkstra(GRAPH, graphData.locations, source, destination, closed);
  
  if (!result) {
    return res.status(404).json({ error: 'No route found' });
  }
  
  res.json(result);
});

router.get('/graph', (req, res) => {
  res.json(graphData);
});

module.exports = router;
