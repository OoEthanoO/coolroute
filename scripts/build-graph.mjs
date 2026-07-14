// Builds public/graph.json — a routable pedestrian graph for Claremont with
// per-edge shade features — from raw Overpass extracts.
//
// Usage: node scripts/build-graph.mjs <dir-with-osm_*.json>
// Inputs: osm_ways.json, osm_trees.json, osm_green.json, osm_buildings.json

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const srcDir = process.argv[2] ?? ".";
const load = (f) => JSON.parse(readFileSync(join(srcDir, f), "utf8")).elements;

const ways = load("osm_ways.json");
const treesRaw = load("osm_trees.json");
const green = load("osm_green.json");
const buildings = load("osm_buildings.json");

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function haversine(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 180; // undirected orientation
}

// ---- spatial grid for point lookups (cell ≈ 30 m) ----
const CELL = 0.00028;
function makeGrid() {
  const m = new Map();
  return {
    add(lat, lon, item) {
      const k = `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
      (m.get(k) ?? m.set(k, []).get(k)).push({ lat, lon, item });
    },
    near(lat, lon, radiusM) {
      const cells = Math.ceil(radiusM / 30) + 1;
      const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
      const out = [];
      for (let i = ci - cells; i <= ci + cells; i++)
        for (let j = cj - cells; j <= cj + cells; j++) {
          const bucket = m.get(`${i}:${j}`);
          if (!bucket) continue;
          for (const p of bucket)
            if (haversine({ lat, lon }, p) <= radiusM) out.push(p);
        }
      return out;
    },
  };
}

// wrap a polygon with its bounding box so inAny can reject cheaply
function withBbox(poly) {
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of poly) {
    if (p.lat < s) s = p.lat;
    if (p.lat > n) n = p.lat;
    if (p.lon < w) w = p.lon;
    if (p.lon > e) e = p.lon;
  }
  return { poly, s, w, n, e };
}

// ---- tree points: individual trees + sampled tree rows; wood polygons kept separate ----
const treeGrid = makeGrid();
const woodPolys = [];
for (const el of treesRaw) {
  if (el.type === "node") treeGrid.add(el.lat, el.lon, 1);
  else if (el.geometry) {
    const tag = el.tags?.natural ?? el.tags?.landuse;
    if (tag === "tree_row") {
      // sample a point every ~8 m along the row
      for (let i = 0; i < el.geometry.length - 1; i++) {
        const a = el.geometry[i], b = el.geometry[i + 1];
        const n = Math.max(1, Math.round(haversine(a, b) / 8));
        for (let s = 0; s <= n; s++)
          treeGrid.add(a.lat + ((b.lat - a.lat) * s) / n, a.lon + ((b.lon - a.lon) * s) / n, 1);
      }
    } else woodPolys.push(withBbox(el.geometry));
  }
}

const greenPolys = green.filter((el) => el.geometry).map((el) => withBbox(el.geometry));

function pointInPoly(lat, lon, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i].lat, xi = poly[i].lon, yj = poly[j].lat, xj = poly[j].lon;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inAny = (lat, lon, polys) =>
  polys.some(
    (P) => lat >= P.s && lat <= P.n && lon >= P.w && lon <= P.e && pointInPoly(lat, lon, P.poly)
  );

// ---- building vertices, tagged with building id for distinct-building counting ----
const bldgGrid = makeGrid();
buildings.forEach((el, bi) => {
  if (el.geometry) for (const g of el.geometry) bldgGrid.add(g.lat, g.lon, bi);
});

// ---- assemble graph ----
const ROAD_CLASS = {
  footway: 0, path: 0, pedestrian: 0, steps: 0, track: 0, cycleway: 0,
  residential: 1, living_street: 1, service: 1, unclassified: 1,
  tertiary: 2, secondary: 2, primary: 2,
};

const nodeIndex = new Map(); // osm id -> compact index
const nodes = [];
const edges = [];

function featuresAt(lat, lon) {
  const treeCount = treeGrid.near(lat, lon, 18).length;
  const distinctBldgs = new Set(bldgGrid.near(lat, lon, 25).map((p) => p.item)).size;
  const wood = inAny(lat, lon, woodPolys);
  const park = wood || inAny(lat, lon, greenPolys);
  return { treeCount, distinctBldgs, wood, park };
}

let skippedFoot = 0;
for (const way of ways) {
  if (!way.geometry || !way.nodes) continue;
  const hw = way.tags?.highway;
  const rc = roadClassOf(hw);
  if (rc === null) continue;
  if (way.tags?.foot === "no" || way.tags?.access === "private") { skippedFoot++; continue; }
  for (let i = 0; i < way.nodes.length - 1; i++) {
    const ga = way.geometry[i], gb = way.geometry[i + 1];
    if (!ga || !gb) continue;
    const len = haversine(ga, gb);
    if (len < 0.5) continue;
    const ai = idx(way.nodes[i], ga), bi = idx(way.nodes[i + 1], gb);
    const mid = { lat: (ga.lat + gb.lat) / 2, lon: (ga.lon + gb.lon) / 2 };
    // sample midpoint plus quarter points for long edges
    const samples = len > 40 ? [mid, { lat: ga.lat + (gb.lat - ga.lat) * 0.25, lon: ga.lon + (gb.lon - ga.lon) * 0.25 }, { lat: ga.lat + (gb.lat - ga.lat) * 0.75, lon: ga.lon + (gb.lon - ga.lon) * 0.75 }] : [mid];
    let tree = 0, bldg = 0, park = 0, wood = 0;
    for (const s of samples) {
      const f = featuresAt(s.lat, s.lon);
      tree += f.treeCount; bldg += f.distinctBldgs; park += f.park ? 1 : 0; wood += f.wood ? 1 : 0;
    }
    tree /= samples.length; bldg /= samples.length;
    const parkFlag = park / samples.length >= 0.5 ? 1 : 0;
    const treeScore = Math.min(10, Math.round(tree * 2 + (wood / samples.length >= 0.5 ? 7 : 0)));
    const bldgScore = Math.min(10, Math.round(bldg * 1.4));
    edges.push([ai, bi, Math.round(len * 10) / 10, Math.round(bearing(ga, gb)), treeScore, bldgScore, parkFlag, rc]);
  }
}

function roadClassOf(hw) {
  return hw != null && hw in ROAD_CLASS ? ROAD_CLASS[hw] : null;
}
function idx(osmId, g) {
  let i = nodeIndex.get(osmId);
  if (i === undefined) {
    i = nodes.length;
    nodeIndex.set(osmId, i);
    nodes.push([Math.round(g.lat * 1e6) / 1e6, Math.round(g.lon * 1e6) / 1e6]);
  }
  return i;
}

// ---- keep only the largest connected component so routing never strands ----
const adj = Array.from({ length: nodes.length }, () => []);
edges.forEach(([a, b], ei) => { adj[a].push([b, ei]); adj[b].push([a, ei]); });
const comp = new Array(nodes.length).fill(-1);
let nComp = 0;
for (let s = 0; s < nodes.length; s++) {
  if (comp[s] !== -1) continue;
  const stack = [s]; comp[s] = nComp;
  while (stack.length) {
    const u = stack.pop();
    for (const [v] of adj[u]) if (comp[v] === -1) { comp[v] = nComp; stack.push(v); }
  }
  nComp++;
}
const sizes = new Array(nComp).fill(0);
comp.forEach((c) => sizes[c]++);
const main = sizes.indexOf(Math.max(...sizes));
const remap = new Array(nodes.length).fill(-1);
const keptNodes = [];
nodes.forEach((n, i) => { if (comp[i] === main) { remap[i] = keptNodes.length; keptNodes.push(n); } });
const keptEdges = edges.filter(([a, b]) => comp[a] === main && comp[b] === main)
  .map(([a, b, ...rest]) => [remap[a], remap[b], ...rest]);

const out = {
  meta: {
    area: "Greater Claremont, CA (incl. La Verne, Pomona, Upland, Montclair edges)",
    bbox: [34.06, -117.76, 34.15, -117.67],
    nodes: keptNodes.length,
    edges: keptEdges.length,
    features: "edge = [a, b, lenM, bearingDeg, treeScore0to10, bldgScore0to10, parkFlag, roadClass(0 path|1 quiet|2 arterial)]",
  },
  nodes: keptNodes,
  edges: keptEdges,
};
mkdirSync("public", { recursive: true });
writeFileSync("public/graph.json", JSON.stringify(out));
console.log(`nodes=${keptNodes.length} edges=${keptEdges.length} (dropped ${nodes.length - keptNodes.length} off-component nodes, ${skippedFoot} no-foot ways)`);
const dist = { tree: 0, bldg: 0, park: 0 };
for (const e of keptEdges) { if (e[4] > 0) dist.tree++; if (e[5] > 0) dist.bldg++; if (e[6]) dist.park++; }
console.log(`edges with tree>0: ${dist.tree}, bldg>0: ${dist.bldg}, park: ${dist.park}`);
