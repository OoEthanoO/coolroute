# CoolRoute 🌳☀️

**Walk by shade, not just distance.** A heat-safe pedestrian navigator for Claremont, CA —
built for the ASPIRE hackathon.

Southern California heat hits elderly people, kids, and outdoor workers hardest. Google Maps
gives you the *shortest* walk; CoolRoute gives you the *coolest* one, and shows you exactly
what it costs: "16% less sun for 1 minute of extra walking."

## How it works

1. **Walking graph** — 8,713 nodes / 10,217 edges extracted from OpenStreetMap
   (every footpath, sidewalk street, and stairway in Claremont), preprocessed into a
   475 KB static JSON.
2. **Shade model** — each edge carries static features (mapped trees, canopy priors by
   street type, 5,128 building footprints, parks, arterial heat islands). At request time
   the sun's altitude/azimuth is computed astronomically for the chosen walk time, and each
   edge gets a shade fraction: tree canopy + building shadows (longer when the sun is low,
   cast across streets perpendicular to the sun) + park cooling.
3. **Routing** — Dijkstra runs twice in the browser (<50 ms): once with cost = distance
   (the "Google Maps route") and once with cost = distance × (1 + w · sun exposure).
   Both render side by side, the CoolRoute colored segment-by-segment by sun exposure.
4. **Live weather** — current temperature / feels-like / UV from Open-Meteo scale the
   heat-load score.

Everything is static + client-side: no backend, no API keys, deploys to Vercel as-is.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

## Deploy

```bash
npx vercel         # that's it — fully static output
```

## Rebuild the map data (optional)

```bash
./scripts/fetch-osm.sh     # re-download raw OSM extracts (Overpass API) into data/osm/
npm run build:graph        # data/osm/*.json -> public/graph.json
```

To cover a different city, change the bounding box in `scripts/fetch-osm.sh` and
`scripts/build-graph.mjs` — nothing else is Claremont-specific.

## Architecture

```
scripts/fetch-osm.sh        Overpass queries: ways, trees, green areas, buildings
scripts/build-graph.mjs     raw OSM -> routable graph with per-edge shade features
src/lib/solar.ts            astronomical sun position (altitude/azimuth)
src/lib/heat.ts             shade fraction, exposure, heat cost model
src/lib/graph.ts            graph + binary-heap Dijkstra
src/components/MapView.tsx  Leaflet map, exposure-colored polylines
src/app/page.tsx            UI: time slider, presets, route comparison
```

## Honest limitations

- OSM has only 19 individually mapped trees in Claremont, so tree shade uses priors by
  street type (footpaths/residential streets are heavily tree-lined here) — a makerspace
  temperature sensor walked along real routes is the planned validation step.
- Building shadows use footprint proximity + sun geometry, not true 3D ray casting.
- Scores are relative estimates for route comparison, not medical guidance.

Map data © OpenStreetMap contributors · Weather by Open-Meteo · Tiles © CARTO
