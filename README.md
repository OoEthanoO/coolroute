# CoolRoute 🌳☀️

**Walk by shade, not just distance.** A heat-safe pedestrian navigator for Claremont, CA —
built for the ASPIRE hackathon.

Southern California heat hits elderly people, kids, and outdoor workers hardest. Google Maps
gives you the *shortest* walk; CoolRoute gives you the *coolest* one, and shows you exactly
what it costs: "16% less sun for 1 minute of extra walking."

## How it works

1. **Walking graph** — 48,579 nodes / 56,415 edges extracted from OpenStreetMap
   (every footpath, sidewalk street, and stairway in greater Claremont, including the
   edges of La Verne, Pomona, Upland, and Montclair), preprocessed into a static JSON
   (2.7 MB raw, ~0.7 MB gzipped over the wire).
2. **Shade model** — each edge carries static features (mapped trees, canopy priors by
   street type, 5,128 building footprints, parks, arterial heat islands). At request time
   the sun's altitude/azimuth is computed astronomically for the chosen walk time, and each
   edge gets a shade fraction: tree canopy + building shadows (longer when the sun is low,
   cast across streets perpendicular to the sun) + park cooling.
3. **Routing** — Dijkstra runs twice in the browser (<50 ms): once with cost = distance
   (the "Google Maps route") and once with cost = distance × (1 + w · sun exposure).
   Both render side by side, the CoolRoute colored segment-by-segment by sun exposure.
4. **Live weather** — measured conditions from the nearest NOAA/NWS observation station
   (for Claremont that's station CMOC1, in town), with Open-Meteo model data as fallback
   and for UV. The source is shown in the UI. Weather follows point A, so routes far from
   Claremont use their local conditions.
5. **Search** — Nominatim geocoding, biased toward Claremont but not restricted to it.
   Pins outside the covered network get a dotted connector to the nearest covered path
   plus a coverage warning.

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
src/lib/weather.ts          NOAA/NWS station observations + Open-Meteo fallback
src/components/MapView.tsx  Leaflet map, exposure-colored polylines, heatmap layer
src/components/SearchBox.tsx  Nominatim location search
src/app/page.tsx            UI: search, time slider, heatmap toggle, route comparison
```

## Honest limitations

- OSM has only 19 individually mapped trees in Claremont, so tree shade uses priors by
  street type (footpaths/residential streets are heavily tree-lined here) — a makerspace
  temperature sensor walked along real routes is the planned validation step.
- Building shadows use footprint proximity + sun geometry, not true 3D ray casting.
- Scores are relative estimates for route comparison, not medical guidance.

Map data © OpenStreetMap contributors · Weather by Open-Meteo · Tiles © CARTO
