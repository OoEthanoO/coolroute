export interface GraphJson {
  meta: { area: string; bbox: number[]; nodes: number; edges: number };
  nodes: [number, number][]; // [lat, lng]
  edges: number[][]; // [a, b, lenM, bearingDeg, tree0to10, bldg0to10, parkFlag, roadClass]
}

export interface Edge {
  a: number;
  b: number;
  len: number;
  bearing: number;
  tree: number;
  bldg: number;
  park: number;
  road: number;
}

export interface RouteResult {
  nodePath: number[];
  edgePath: number[];
}

export function haversineM(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() { return this.keys.length; }
  push(key: number, val: number) {
    const k = this.keys, v = this.vals;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const k = this.keys, v = this.vals;
    const top: [number, number] = [k[0], v[0]];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < k.length && k[l] < k[s]) s = l;
        if (r < k.length && k[r] < k[s]) s = r;
        if (s === i) break;
        [k[s], k[i]] = [k[i], k[s]];
        [v[s], v[i]] = [v[i], v[s]];
        i = s;
      }
    }
    return top;
  }
}

export class Graph {
  nodes: [number, number][];
  edges: Edge[];
  /** adj[node] = flat pairs [neighbor, edgeIndex, ...] */
  private adj: Int32Array[];

  constructor(data: GraphJson) {
    this.nodes = data.nodes;
    this.edges = data.edges.map(([a, b, len, bearing, tree, bldg, park, road]) => ({
      a, b, len, bearing, tree, bldg, park, road,
    }));
    const counts = new Int32Array(this.nodes.length);
    for (const e of this.edges) { counts[e.a]++; counts[e.b]++; }
    this.adj = Array.from(counts, (c) => new Int32Array(c * 2));
    const fill = new Int32Array(this.nodes.length);
    this.edges.forEach((e, ei) => {
      this.adj[e.a][fill[e.a] * 2] = e.b; this.adj[e.a][fill[e.a] * 2 + 1] = ei; fill[e.a]++;
      this.adj[e.b][fill[e.b] * 2] = e.a; this.adj[e.b][fill[e.b] * 2 + 1] = ei; fill[e.b]++;
    });
  }

  nearest(lat: number, lng: number): number {
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let best = 0, bestD = Infinity;
    for (let i = 0; i < this.nodes.length; i++) {
      const dLat = this.nodes[i][0] - lat;
      const dLng = (this.nodes[i][1] - lng) * cosLat;
      const d = dLat * dLat + dLng * dLng;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  shortestPath(src: number, dst: number, cost: (e: Edge) => number): RouteResult | null {
    const n = this.nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prevNode = new Int32Array(n).fill(-1);
    const prevEdge = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    dist[src] = 0;
    const heap = new MinHeap();
    heap.push(0, src);
    while (heap.size) {
      const [d, u] = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === dst) break;
      const a = this.adj[u];
      for (let i = 0; i < a.length; i += 2) {
        const v = a[i], ei = a[i + 1];
        if (done[v]) continue;
        const nd = d + cost(this.edges[ei]);
        if (nd < dist[v]) {
          dist[v] = nd; prevNode[v] = u; prevEdge[v] = ei;
          heap.push(nd, v);
        }
      }
    }
    if (!isFinite(dist[dst])) return null;
    const nodePath: number[] = [], edgePath: number[] = [];
    for (let u = dst; u !== src; u = prevNode[u]) {
      nodePath.push(u);
      edgePath.push(prevEdge[u]);
    }
    nodePath.push(src);
    nodePath.reverse(); edgePath.reverse();
    return { nodePath, edgePath };
  }
}
