# Example map data

Data for the example maps on the home page (`gallery/maps/`). Each file is made by the script next to it, so it can
be refreshed with `node gallery/data/<script>`.

| File | What | Source | License |
|---|---|---|---|
| `bogota-estratos.geojson` | 13,001 residential blocks (manzanas) across central Bogotá with their socio-economic stratum (estrato 1–6); estrato 0 (not residential) left out | Secretaría Distrital de Planeación (SDP), published by IDECA (UAECD) through its mapping service, layer *Manzanas de estrato* | CC BY 4.0 |
| `bogota-localidades.geojson` | Bogotá's 19 urban localidades with the 2020 population projection and density (people per km², computed from the shapes); Sumapaz (rural) left out; accents restored in names | SDP / IDECA, layer *Proyección de Población. Año 2020* | CC BY 4.0 |
| `world-countries.geojson` | Countries with population, GDP (million USD) and GDP per person; Antarctica left out | Natural Earth, admin-0 countries 1:110m | Public domain |

The IDECA license is stated as CC BY 4.0 in IDECA's own reports; the dataset pages on the Bogotá open data portal
weren't reachable when this data was fetched (2026-12-02), so check them if you reuse the data elsewhere. Credit
lines are in each map's `map.json` and appear on the map pages and the home page.
