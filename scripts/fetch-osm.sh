#!/bin/zsh
# Fetch OSM data for the greater Claremont area from Overpass, trying mirrors in order.
cd "$(dirname "$0")/../data/osm" || exit 1
# south,west,north,east — all of Claremont plus margins into La Verne, Pomona, Upland, Montclair
BBOX="34.06,-117.76,34.15,-117.67"
UA="CoolRoute-hackathon/1.0 (educational demo; ethanxucoder@gmail.com)"
MIRRORS=(
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
  "https://overpass.private.coffee/api/interpreter"
  "https://overpass-api.de/api/interpreter"
  "https://overpass.kumi.systems/api/interpreter"
)

fetch() { # $1=outfile $2=query
  local out=$1 q=$2
  if [ -s "$out" ] && head -c 1 "$out" | grep -q '{'; then echo "SKIP $out (exists)"; return 0; fi
  for EP in $MIRRORS; do
    echo "trying $EP for $out"
    curl -s -m 300 -A "$UA" -X POST "$EP" --data-urlencode "data=$q" -o "$out"
    if head -c 1 "$out" | grep -q '{'; then echo "OK $out from $EP ($(du -h $out | cut -f1))"; return 0; fi
    sleep 2
  done
  echo "FAILED $out"; return 1
}

fetch osm_ways.json "[out:json][timeout:240];(way[\"highway\"~\"^(footway|path|pedestrian|residential|living_street|service|track|steps|cycleway|tertiary|secondary|primary|unclassified)$\"]($BBOX););out geom;"
fetch osm_trees.json "[out:json][timeout:240];(node[\"natural\"=\"tree\"]($BBOX);way[\"natural\"=\"tree_row\"]($BBOX);way[\"natural\"=\"wood\"]($BBOX);way[\"landuse\"=\"forest\"]($BBOX););out geom;"
fetch osm_green.json "[out:json][timeout:240];(way[\"leisure\"~\"^(park|garden|golf_course|pitch)$\"]($BBOX);way[\"landuse\"~\"^(grass|recreation_ground|meadow|cemetery|orchard|village_green)$\"]($BBOX););out geom;"
fetch osm_buildings.json "[out:json][timeout:240];(way[\"building\"]($BBOX););out geom;"
echo ALL_FETCHES_ATTEMPTED
