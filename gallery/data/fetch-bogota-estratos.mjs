// Downloads residential blocks (manzanas) with their socio-economic stratum (estrato 1–6) for a central slice of
// Bogotá from the city's mapping service and writes bogota-estratos.geojson next to this script.
// Source: Secretaría Distrital de Planeación (SDP), published by IDECA (UAECD), CC BY 4.0.
// Usage: node gallery/data/fetch-bogota-estratos.mjs
import { writeFileSync } from 'node:fs';

const LAYER = 'https://serviciosgis.catastrobogota.gov.co/arcgis/rest/services/ordenamientoterritorial/estratificacion/MapServer/1/query';
// A wide band across the city (Centro, Teusaquillo, Chapinero, Barrios Unidos, Puente Aranda, Kennedy and
// neighbours), wider than tall so it fills a landscape hero.
const BOX = { xmin: -74.17, ymin: 4.59, xmax: -74.03, ymax: 4.70 };
const PAGE = 2000;

const features = [];
for (let offset = 0; ; offset += PAGE) {
  const params = new URLSearchParams({
    where: 'ESTRATO > 0', // 0 = not residential (parks, industry, institutions)
    geometry: JSON.stringify({ ...BOX, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryEnvelope',
    inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'CODIGO_MANZANA,ESTRATO', outSR: '4326',
    geometryPrecision: '6', maxAllowableOffset: '0.00002', orderByFields: 'OBJECTID',
    resultOffset: String(offset), resultRecordCount: String(PAGE), f: 'geojson',
  });
  const res = await fetch(`${LAYER}?${params}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const page = await res.json();
  if (page.error) throw new Error(JSON.stringify(page.error));
  features.push(...page.features);
  process.stderr.write(`\r${features.length} blocks`);
  if (page.features.length < PAGE) break;
}
const out = {
  type: 'FeatureCollection',
  features: features
    .filter(f => f.geometry)
    .map(f => ({ type: 'Feature', properties: { manzana: f.properties.CODIGO_MANZANA, estrato: f.properties.ESTRATO }, geometry: f.geometry })),
};
writeFileSync(new URL('./bogota-estratos.geojson', import.meta.url), JSON.stringify(out));
console.error(`\nwrote ${out.features.length} blocks`);
