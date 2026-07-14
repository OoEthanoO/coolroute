"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Graph, haversineM, type GraphJson } from "@/lib/graph";
import { fetchWeather, type Weather } from "@/lib/weather";
import { sunAt } from "@/lib/solar";
import { exposure, heatCost, tempFactor, WALK_SPEED_MPS } from "@/lib/heat";
import type { RouteSegment } from "@/components/MapView";
import SearchBox from "@/components/SearchBox";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-slate-100 text-slate-500">
      Loading map…
    </div>
  ),
});

const CENTER: [number, number] = [34.0985, -117.7125];

type LatLng = [number, number];

const PRESETS: { label: string; from: LatLng; to: LatLng }[] = [
  { label: "Village → Harvey Mudd", from: [34.0953, -117.7198], to: [34.1062, -117.7104] },
  { label: "Pomona → Pitzer", from: [34.0972, -117.7141], to: [34.1029, -117.7047] },
  { label: "Scripps → Village", from: [34.1033, -117.7118], to: [34.0953, -117.7198] },
];

interface RouteStats {
  distM: number;
  minutes: number;
  sunM: number;
  shadePct: number;
  heatLoad: number;
}

function fmtDist(m: number) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
}

export default function Home() {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [graphErr, setGraphErr] = useState<string | null>(null);
  const [weather, setWeather] = useState<Weather | null>(null);
  const [points, setPoints] = useState<{ start: LatLng | null; end: LatLng | null }>({
    start: PRESETS[0].from,
    end: PRESETS[0].to,
  });
  const [useNow, setUseNow] = useState(false);
  const [hour, setHour] = useState(14); // 2 pm default: peak heat, demo-friendly
  const [heatWeight, setHeatWeight] = useState(3);
  const [heatmapOn, setHeatmapOn] = useState(false);

  useEffect(() => {
    fetch("/graph.json")
      .then((r) => r.json())
      .then((data: GraphJson) => setGraph(new Graph(data)))
      .catch(() => setGraphErr("Could not load the walking network."));
  }, []);

  // Weather follows point A (rounded to ~2 km buckets so we don't refetch on
  // every small pin move). Null weather just means a neutral heat factor.
  const wPos = points.start ?? CENTER;
  const wLat = Math.round(wPos[0] * 50) / 50;
  const wLng = Math.round(wPos[1] * 50) / 50;
  useEffect(() => {
    let alive = true;
    fetchWeather(wLat, wLng).then((w) => {
      if (alive) setWeather(w);
    });
    return () => {
      alive = false;
    };
  }, [wLat, wLng]);

  const sunDate = useMemo(() => {
    const d = new Date();
    if (!useNow) d.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
    return d;
  }, [useNow, hour]);

  const sun = useMemo(() => sunAt(sunDate, CENTER[0], CENTER[1]), [sunDate]);

  const result = useMemo(() => {
    const { start, end } = points;
    if (!graph || !start || !end) return null;
    const a = graph.nearest(start[0], start[1]);
    const b = graph.nearest(end[0], end[1]);
    if (a === b) return null;
    const snapM = Math.max(
      haversineM(start, graph.nodes[a]),
      haversineM(end, graph.nodes[b])
    );
    const fast = graph.shortestPath(a, b, (e) => e.len);
    const cool = graph.shortestPath(a, b, (e) => heatCost(e, sun, heatWeight));
    if (!fast || !cool) return null;

    const tf = tempFactor(weather?.apparentF ?? null);
    const build = (r: { nodePath: number[]; edgePath: number[] }) => {
      const segments: RouteSegment[] = [];
      let distM = 0,
        sunM = 0;
      for (let i = 0; i < r.edgePath.length; i++) {
        const e = graph.edges[r.edgePath[i]];
        const x = exposure(e, sun);
        distM += e.len;
        sunM += e.len * x;
        segments.push({
          latlngs: [graph.nodes[r.nodePath[i]], graph.nodes[r.nodePath[i + 1]]],
          exposure: x,
        });
      }
      const stats: RouteStats = {
        distM,
        minutes: distM / WALK_SPEED_MPS / 60,
        sunM,
        shadePct: distM > 0 ? (1 - sunM / distM) * 100 : 0,
        heatLoad: Math.round((sunM * tf) / 10),
      };
      return { segments, stats };
    };
    return { fast: build(fast), cool: build(cool), snapM };
  }, [graph, points, sun, heatWeight, weather]);

  // geometry is stable while the heatmap is on; only exposures track the sun
  const heatmapGeom = useMemo<[number, number][][] | null>(() => {
    if (!heatmapOn || !graph) return null;
    return graph.edges.map((e) => [graph.nodes[e.a], graph.nodes[e.b]]);
  }, [heatmapOn, graph]);

  const heatmapExposure = useMemo<Float32Array | null>(() => {
    if (!heatmapOn || !graph) return null;
    return Float32Array.from(graph.edges, (e) => exposure(e, sun));
  }, [heatmapOn, graph, sun]);

  const onMapClick = useCallback((lat: number, lng: number) => {
    setPoints(({ start, end }) => {
      if (start && end) return { start: [lat, lng], end: null }; // restart selection
      if (!start) return { start: [lat, lng], end: null };
      return { start, end: [lat, lng] };
    });
  }, []);

  const night = sun.altitudeDeg <= 0;
  const f = result?.fast.stats;
  const c = result?.cool.stats;
  const sunSaved = f && c && f.sunM > 0 ? Math.round((1 - c.sunM / f.sunM) * 100) : 0;
  const extraMin = f && c ? c.minutes - f.minutes : 0;

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900 md:flex-row">
      <aside className="z-10 flex max-h-[55dvh] w-full flex-col gap-4 overflow-y-auto border-b border-slate-200 bg-white p-5 shadow-lg md:h-full md:max-h-none md:w-[390px] md:border-b-0 md:border-r">
        <header>
          <h1 className="text-2xl font-extrabold tracking-tight">
            <span className="text-sky-600">Cool</span>Route
            <span className="ml-2 align-middle text-lg">🌳☀️</span>
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Walk Claremont by shade, not just distance. Search below or click the map to set{" "}
            <b className="text-teal-700">A</b> and <b className="text-violet-700">B</b>.
          </p>
        </header>

        <section className="space-y-2">
          <SearchBox
            label="A"
            accent="text-teal-700"
            placeholder="From — e.g. Claremont Village"
            onSelect={(lat, lng) => setPoints((p) => ({ ...p, start: [lat, lng] }))}
          />
          <SearchBox
            label="B"
            accent="text-violet-700"
            placeholder="To — e.g. Harvey Mudd College"
            onSelect={(lat, lng) => setPoints((p) => ({ ...p, end: [lat, lng] }))}
          />
        </section>

        <section className="flex gap-2 text-sm">
          <div className="flex-1 rounded-lg bg-orange-50 px-3 py-2" title={weather?.source}>
            <div className="text-xs text-slate-500">Right now</div>
            <div className="font-semibold">
              {weather ? `${Math.round(weather.tempF)}°F` : "—"}
              {weather && (
                <span className="ml-1 font-normal text-slate-500">
                  feels {Math.round(weather.apparentF)}°
                </span>
              )}
            </div>
            {weather && <div className="text-[10px] leading-tight text-slate-400">{weather.source}</div>}
          </div>
          <div className="flex-1 rounded-lg bg-amber-50 px-3 py-2">
            <div className="text-xs text-slate-500">UV index</div>
            <div className="font-semibold">{weather?.uv != null ? weather.uv.toFixed(1) : "—"}</div>
          </div>
          <div className="flex-1 rounded-lg bg-sky-50 px-3 py-2">
            <div className="text-xs text-slate-500">Sun altitude</div>
            <div className="font-semibold">{night ? "Set 🌙" : `${Math.round(sun.altitudeDeg)}°`}</div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-center justify-between">
            <label className="text-sm font-semibold">Time of walk</label>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" checked={useNow} onChange={(e) => setUseNow(e.target.checked)} />
              use current time
            </label>
          </div>
          <input
            type="range"
            min={5}
            max={20}
            step={0.25}
            value={hour}
            disabled={useNow}
            onChange={(e) => setHour(Number(e.target.value))}
            className="mt-2 w-full accent-sky-600 disabled:opacity-40"
          />
          <div className="text-center text-sm font-medium text-slate-700">
            {useNow
              ? new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
              : `${((Math.floor(hour) + 11) % 12) + 1}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`}
            {night && <span className="ml-2 text-slate-400">(sun is down — everything is “shade”)</span>}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold">🔥 Heatmap mode</div>
              <p className="text-xs text-slate-500">
                Color every path in town by sun exposure at this time.
              </p>
            </div>
            <button
              role="switch"
              aria-checked={heatmapOn}
              aria-label="Toggle heatmap mode"
              onClick={() => setHeatmapOn((v) => !v)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${heatmapOn ? "bg-emerald-600" : "bg-slate-300"}`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${heatmapOn ? "translate-x-5" : ""}`}
              />
            </button>
          </div>
        </section>

        <section>
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Try a campus walk
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => setPoints({ start: p.from, end: p.to })}
                className="rounded-full border border-slate-300 px-3 py-1 text-xs font-medium hover:border-sky-500 hover:text-sky-700"
              >
                {p.label}
              </button>
            ))}
            <button
              onClick={() => setPoints({ start: null, end: null })}
              className="rounded-full border border-red-200 px-3 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
            >
              clear
            </button>
          </div>
        </section>

        {graphErr && <p className="text-sm text-red-600">{graphErr}</p>}
        {!graph && !graphErr && <p className="text-sm text-slate-400">Loading walking network…</p>}

        {f && c && (
          <>
            {result!.snapM > 400 && (
              <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                ⚠️ A pin is {(result!.snapM / 1000).toFixed(1)} km outside the covered walking
                network (greater Claremont). The dotted line shows the gap; the route starts from
                the nearest covered path.
              </section>
            )}
            <section className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 p-3 text-white shadow">
              <div className="text-2xl font-extrabold">
                {sunSaved > 0 ? `${sunSaved}% less sun` : "Already the coolest path"}
              </div>
              <div className="text-sm opacity-90">
                {sunSaved > 0
                  ? `for ${extraMin < 0.5 ? "almost no" : `only ${extraMin.toFixed(0)} min`} extra walking`
                  : "The fastest route is also the shadiest here."}
              </div>
            </section>

            <section className="grid grid-cols-2 gap-2">
              <RouteCard
                title="Fastest route"
                subtitle="what a normal map gives you"
                stats={f}
                accent="border-slate-300"
                badge="─ ─ gray dashed line"
              />
              <RouteCard
                title="CoolRoute"
                subtitle="optimized for shade"
                stats={c}
                accent="border-emerald-400"
                badge="■ line colored by sun exposure"
                highlight
              />
            </section>

            <section className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">Heat avoidance</span>
                <span className="text-xs text-slate-500">
                  {heatWeight === 0 ? "off" : heatWeight <= 2 ? "mild" : heatWeight <= 4 ? "strong" : "max"}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={6}
                step={1}
                value={heatWeight}
                onChange={(e) => setHeatWeight(Number(e.target.value))}
                className="mt-1 w-full accent-emerald-600"
              />
              <p className="mt-1 text-xs text-slate-500">
                How many extra meters you’d walk to avoid one meter of full sun.
              </p>
            </section>
          </>
        )}

        <section className="mt-auto space-y-2 pt-2">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>shaded</span>
            <div
              className="h-2 flex-1 rounded-full"
              style={{
                background:
                  "linear-gradient(to right, hsl(140,78%,42%), hsl(70,78%,42%), hsl(0,78%,42%))",
              }}
            />
            <span>full sun</span>
          </div>
          <p className="text-[11px] leading-snug text-slate-400">
            Shade model: mapped trees + canopy priors, building shadows from 5,128 OSM footprints
            vs. live sun angle, parks &amp; arterial heat islands. Map data © OpenStreetMap
            contributors · Weather: Open-Meteo. Estimates for demo purposes.
          </p>
        </section>
      </aside>

      <main className="relative min-h-0 flex-1">
        <MapView
          start={points.start}
          end={points.end}
          fastRoute={result?.fast.segments ?? null}
          coolRoute={result?.cool.segments ?? null}
          heatmapGeom={heatmapGeom}
          heatmapExposure={heatmapExposure}
          onMapClick={onMapClick}
        />
      </main>
    </div>
  );
}

function RouteCard({
  title,
  subtitle,
  stats,
  accent,
  badge,
  highlight,
}: {
  title: string;
  subtitle: string;
  stats: RouteStats;
  accent: string;
  badge: string;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-xl border-2 ${accent} ${highlight ? "bg-emerald-50/60" : "bg-white"} p-3`}>
      <div className="text-sm font-bold">{title}</div>
      <div className="text-[11px] text-slate-500">{subtitle}</div>
      <dl className="mt-2 space-y-1 text-sm">
        <Row k="Distance" v={fmtDist(stats.distM)} />
        <Row k="Time" v={`${Math.max(1, Math.round(stats.minutes))} min`} />
        <Row k="In direct sun" v={fmtDist(stats.sunM)} strong />
        <Row k="Shade" v={`${Math.round(stats.shadePct)}%`} />
        <Row k="Heat load" v={String(stats.heatLoad)} />
      </dl>
      <div className="mt-2 text-[10px] text-slate-400">{badge}</div>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-500">{k}</dt>
      <dd className={strong ? "font-bold" : "font-medium"}>{v}</dd>
    </div>
  );
}
