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
  /** every edge of the walking network, colored by exposure; null hides the layer */
  heatmap: RouteSegment[] | null;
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

export default function MapView({ start, end, fastRoute, coolRoute, heatmap, onMapClick }: Props) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const routesRef = useRef<L.LayerGroup | null>(null);
  const heatRef = useRef<L.LayerGroup | null>(null);
  const heatRendererRef = useRef<L.Canvas | null>(null);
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
    // heatmap sits below routes (overlayPane is 400) and renders on canvas: ~10k
    // polylines are far too many for Leaflet's default SVG renderer
    map.createPane("heat").style.zIndex = "350";
    heatRendererRef.current = L.canvas({ pane: "heat", padding: 0.3 });
    heatRef.current = L.layerGroup().addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    routesRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The container starts at zero size under flex + dynamic import; keep Leaflet in sync.
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(divRef.current);
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const g = heatRef.current;
    const renderer = heatRendererRef.current;
    if (!g || !renderer) return;
    g.clearLayers();
    if (!heatmap) return;
    for (const seg of heatmap) {
      L.polyline(seg.latlngs, {
        renderer,
        pane: "heat",
        color: exposureColor(seg.exposure),
        weight: 2.5,
        opacity: 0.75,
        interactive: false,
      }).addTo(g);
    }
  }, [heatmap]);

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
