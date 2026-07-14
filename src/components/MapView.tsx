"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface RouteSegment {
  latlngs: [number, number][];
  exposure: number; // 0 shaded .. 1 full sun
}

interface Props {
  start: [number, number] | null;
  end: [number, number] | null;
  fastRoute: RouteSegment[] | null;
  coolRoute: RouteSegment[] | null;
  /**
   * Heatmap of the whole walking network, split so the static geometry can be
   * projected once while exposures change with the sun: geom[i] is a segment's
   * [[lat,lng],[lat,lng]], exposure[i] its current sun exposure. Null hides it.
   */
  heatmapGeom: [number, number][][] | null;
  heatmapExposure: Float32Array | null;
  onMapClick: (lat: number, lng: number) => void;
}

/** green (shaded) -> amber -> red (full sun) */
export function exposureColor(x: number): string {
  const hue = 140 * (1 - Math.min(1, Math.max(0, x)));
  return `hsl(${hue}, 78%, 42%)`;
}

function pinIcon(label: string, bg: string) {
  return L.divIcon({
    className: "",
    html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${bg};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;">
      <span style="transform:rotate(45deg);color:#fff;font:700 13px system-ui;">${label}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

export default function MapView({
  start,
  end,
  fastRoute,
  coolRoute,
  heatmapGeom,
  heatmapExposure,
  onMapClick,
}: Props) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const routesRef = useRef<L.LayerGroup | null>(null);
  const heatGeomRef = useRef<[number, number][][] | null>(null);
  const heatWorldRef = useRef<Float64Array | null>(null); // cached projection of heatGeom
  const heatExpRef = useRef<Float32Array | null>(null);
  const heatRedrawRef = useRef<(() => void) | null>(null);
  const clickRef = useRef(onMapClick);
  useEffect(() => {
    clickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    if (!divRef.current || mapRef.current) return;
    const map = L.map(divRef.current, { zoomControl: true }).setView([34.099, -117.712], 15);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
      maxZoom: 19,
    }).addTo(map);
    map.on("click", (ev: L.LeafletMouseEvent) => clickRef.current(ev.latlng.lat, ev.latlng.lng));
    // The heatmap is ~56k line segments — far too many for Leaflet path layers
    // (even batched, Leaflet re-converts and re-projects every point per update,
    // ~600ms a frame). Instead we stroke them straight onto one raw canvas:
    // project + draw the whole network in a few tens of ms.
    map.createPane("heat").style.zIndex = "350";
    const heatCanvas = document.createElement("canvas");
    heatCanvas.style.pointerEvents = "none";
    map.getPane("heat")!.appendChild(heatCanvas);

    const REF_ZOOM = 15;
    const redrawHeat = () => {
      const geom = heatGeomRef.current;
      const exp = heatExpRef.current;
      const size = map.getSize();
      const dpr = window.devicePixelRatio || 1;
      // panes translate as the map pans; re-pin the canvas to the viewport
      L.DomUtil.setPosition(heatCanvas, map.containerPointToLayerPoint([0, 0]));
      heatCanvas.width = size.x * dpr;
      heatCanvas.height = size.y * dpr;
      heatCanvas.style.width = `${size.x}px`;
      heatCanvas.style.height = `${size.y}px`;
      const ctx = heatCanvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);
      if (!geom || !exp) return;
      // Project the (static) geometry once into world pixels at a fixed zoom;
      // every redraw after that is pure scale-and-offset arithmetic.
      if (!heatWorldRef.current) {
        const w = new Float64Array(geom.length * 4);
        for (let i = 0; i < geom.length; i++) {
          const p0 = map.project(geom[i][0], REF_ZOOM);
          const p1 = map.project(geom[i][1], REF_ZOOM);
          w[i * 4] = p0.x; w[i * 4 + 1] = p0.y; w[i * 4 + 2] = p1.x; w[i * 4 + 3] = p1.y;
        }
        heatWorldRef.current = w;
      }
      const w = heatWorldRef.current;
      const s = Math.pow(2, map.getZoom() - REF_ZOOM);
      const origin = map.getPixelOrigin();
      const paneOff = map.layerPointToContainerPoint(L.point(0, 0));
      const ox = paneOff.x - origin.x;
      const oy = paneOff.y - origin.y;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = 0.75;
      ctx.lineCap = "round";
      // group segments by quantized exposure so each color strokes as one path
      const BUCKETS = 20;
      const byBucket: number[][] = Array.from({ length: BUCKETS }, () => []);
      for (let i = 0; i < exp.length; i++) {
        const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor(exp[i] * BUCKETS)));
        byBucket[b].push(i);
      }
      for (let b = 0; b < BUCKETS; b++) {
        if (!byBucket[b].length) continue;
        ctx.strokeStyle = exposureColor((b + 0.5) / BUCKETS);
        ctx.beginPath();
        for (const i of byBucket[b]) {
          const x0 = w[i * 4] * s + ox, y0 = w[i * 4 + 1] * s + oy;
          const x1 = w[i * 4 + 2] * s + ox, y1 = w[i * 4 + 3] * s + oy;
          if (
            (x0 < 0 && x1 < 0) || (x0 > size.x && x1 > size.x) ||
            (y0 < 0 && y1 < 0) || (y0 > size.y && y1 > size.y)
          )
            continue; // off-screen
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
        ctx.stroke();
      }
    };
    heatRedrawRef.current = redrawHeat;
    map.on("moveend zoomend resize", redrawHeat);
    // the canvas isn't scaled during the zoom animation, so hide it until zoomend
    map.on("zoomstart", () => { heatCanvas.style.display = "none"; });
    map.on("zoomend", () => { heatCanvas.style.display = ""; });

    markersRef.current = L.layerGroup().addTo(map);
    routesRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The container starts at zero size under flex + dynamic import; keep Leaflet in sync.
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(divRef.current);
    return () => {
      ro.disconnect();
      heatRedrawRef.current = null;
      map.remove(); // also tears down panes and the heat canvas
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    heatGeomRef.current = heatmapGeom;
    heatWorldRef.current = null; // geometry changed -> reproject on next draw
    heatRedrawRef.current?.();
  }, [heatmapGeom]);

  useEffect(() => {
    heatExpRef.current = heatmapExposure;
    heatRedrawRef.current?.();
  }, [heatmapExposure]);

  useEffect(() => {
    const g = markersRef.current;
    if (!g) return;
    g.clearLayers();
    if (start) L.marker(start, { icon: pinIcon("A", "#0f766e") }).addTo(g);
    if (end) L.marker(end, { icon: pinIcon("B", "#7c3aed") }).addTo(g);
  }, [start, end]);

  useEffect(() => {
    const g = routesRef.current;
    const map = mapRef.current;
    if (!g || !map) return;
    g.clearLayers();
    if (fastRoute) {
      const all = fastRoute.flatMap((s) => s.latlngs);
      L.polyline(all, { color: "#475569", weight: 5, opacity: 0.75, dashArray: "6 8" }).addTo(g);
    }
    if (coolRoute) {
      for (const seg of coolRoute) {
        L.polyline(seg.latlngs, {
          color: exposureColor(seg.exposure),
          weight: 6,
          opacity: 0.95,
        }).addTo(g);
      }
    }
    // dotted connectors from the pins to where the walking network actually
    // starts, so an off-network pin doesn't look like a broken route
    const route = coolRoute ?? fastRoute;
    if (route && route.length > 0) {
      const first = route[0].latlngs[0];
      const last = route[route.length - 1].latlngs[1];
      for (const [pin, endpoint] of [
        [start, first],
        [end, last],
      ] as const) {
        if (pin) {
          L.polyline([pin, endpoint], {
            color: "#64748b",
            weight: 2.5,
            dashArray: "1 7",
            opacity: 0.9,
          }).addTo(g);
        }
      }
    }
    const fitTargets = [
      ...((coolRoute ?? fastRoute)?.flatMap((s) => s.latlngs) ?? []),
      ...(start ? [start] : []),
      ...(end ? [end] : []),
    ];
    if (fitTargets.length > 1) {
      const raf = requestAnimationFrame(() => {
        if (mapRef.current !== map) return; // map was torn down before the frame fired
        map.invalidateSize();
        map.fitBounds(L.latLngBounds(fitTargets).pad(0.18));
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [fastRoute, coolRoute, start, end]);

  return <div ref={divRef} className="h-full w-full" />;
}
