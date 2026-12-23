#!/usr/bin/env bash
# Downloads the raw inputs for build-data.mjs into tools/raw/ (data only; never executed).
set -euo pipefail
cd "$(dirname "$0")/raw"
B=https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson
for f in ne_50m_admin_0_map_subunits ne_10m_admin_0_map_subunits ne_10m_populated_places ne_50m_admin_0_breakaway_disputed_areas ne_10m_admin_0_disputed_areas; do
  curl -sSfL -o "$f.geojson" "$B/$f.geojson"
done
# cross-check sources (used by validate.mjs only)
curl -sSfL -o mledoze_countries.json https://raw.githubusercontent.com/mledoze/countries/master/countries.json
Q='SELECT ?iso ?capLabel ?coord WHERE { ?c wdt:P297 ?iso . ?c p:P36 ?st . ?st ps:P36 ?cap . FILTER NOT EXISTS { ?st pq:P582 ?end } ?cap wdt:P625 ?coord . SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }'
curl -sSf -G -A 'geo-data-build/1.0' -H 'Accept: application/sparql-results+json' --data-urlencode "query=$Q" https://query.wikidata.org/sparql -o wikidata_capitals.json
