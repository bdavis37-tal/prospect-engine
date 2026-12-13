import type { Site } from "./groupEconomics";
const doe = "https://arcgis.netl.doe.gov/server/rest/services/Hosted/";
const gulf =
  "https://gis.boem.gov/server/rest/services/BOEM_BSEE/GOA_Layers/FeatureServer/";
export const sources = {
  fields: {
    label: "Oil & gas fields",
    by: "DOE NETL · NATCARB Atlas V",
    url: doe + "Oil_Gas_Atlas5_v3_final/FeatureServer/0",
    fields: "field_name,field_type,reservoir1,state_src",
    color: "#8252a6",
    shape: "rings",
  },
  crude: {
    label: "Crude trunk lines",
    by: "EIA via NETL",
    url: doe + "EIA_pipeline_data/FeatureServer/2",
    fields: "pipename,opername",
    color: "#bd5521",
    shape: "paths",
  },
  platforms: {
    label: "Gulf platforms",
    by: "BOEM / BSEE",
    url: gulf + "0",
    fields: "COMPLEX_ID_NUM,REMOVAL_DATE",
    color: "#883fa6",
    shape: "point",
  },
  pipelines: {
    label: "Gulf pipelines",
    by: "BOEM / BSEE",
    url: gulf + "2",
    fields: "SEGMENT_NUM,STATUS_CODE,PROD_CODE",
    color: "#ad4a16",
    shape: "paths",
  },
} as const;
export type LayerName = keyof typeof sources;
export type PickedSite = Site & {
  name: string;
  source?: LayerName;
  detail?: string;
};
export type Extent = {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
};
export type Reference = {
  name: string;
  detail: string;
  coordinates: [number, number][][];
  point?: Site;
};
type RecordData = {
  attributes?: Record<string, unknown>;
  geometry?: {
    x: number;
    y: number;
    rings?: number[][][];
    paths?: number[][][];
  };
};
export function queryUrl(key: LayerName, extent: Extent) {
  const { west, south, east, north, zoom } = extent;
  const round = (v: number, fn: (n: number) => number) => fn(v * 100) / 100;
  const params = new URLSearchParams({
    f: "json",
    where: key === "platforms" ? "REMOVAL_DATE IS NULL" : "1=1",
    geometry: [
      round(west, Math.floor),
      round(south, Math.floor),
      round(east, Math.ceil),
      round(north, Math.ceil),
    ].join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    outSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: sources[key].fields,
    returnGeometry: "true",
    resultRecordCount: "500",
    maxAllowableOffset: String(Math.max(0.00001, 0.35 / 2 ** zoom).toFixed(6)),
    geometryPrecision: "6",
  });
  return sources[key].url + "/query?" + params;
}
export function parseReference(
  key: LayerName,
  item: RecordData,
): Reference | null {
  const g = item?.geometry,
    a = item?.attributes;
  if (!g || !a) return null;
  const str = (v: unknown) =>
    typeof v === "string" || typeof v === "number"
      ? String(v).trim().slice(0, 120)
      : "";
  const label =
    key === "fields"
      ? str(a.field_name)
      : key === "crude"
        ? str(a.pipename)
        : key === "platforms"
          ? "Platform complex " + str(a.COMPLEX_ID_NUM)
          : "Pipeline segment " + str(a.SEGMENT_NUM);
  const details =
    key === "fields"
      ? [a.state_src, a.field_type, a.reservoir1]
      : key === "crude"
        ? [a.opername]
        : key === "pipelines"
          ? [a.PROD_CODE, a.STATUS_CODE]
          : [];
  const feature = {
    name: label || sources[key].label,
    detail: details.map(str).filter(Boolean).join(" · "),
  };
  const shape = sources[key].shape;
  if (shape === "point")
    return Number.isFinite(g.y) &&
      Number.isFinite(g.x) &&
      Math.abs(g.y) <= 90 &&
      Math.abs(g.x) <= 180
      ? {
          ...feature,
          coordinates: [],
          point: { latitude: g.y, longitude: g.x },
        }
      : null;
  const paths = g[shape];
  if (!Array.isArray(paths)) return null;
  const coordinates = paths
    .filter(
      (path) =>
        Array.isArray(path) &&
        path.length >= (shape === "rings" ? 3 : 2) &&
        path.every(
          (p) =>
            Array.isArray(p) &&
            Number.isFinite(p[0]) &&
            Number.isFinite(p[1]) &&
            Math.abs(p[0]) <= 180 &&
            Math.abs(p[1]) <= 90,
        ),
    )
    .map((line) => line.map(([x, y]): [number, number] => [y, x]));
  return coordinates.length ? { ...feature, coordinates } : null;
}
export async function referenceData(
  key: LayerName,
  extent: Extent,
  signal: AbortSignal,
) {
  const res = await fetch(queryUrl(key, extent), {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!res.ok) throw Error("Layer unavailable");
  const result: {
    features?: RecordData[];
    error?: unknown;
    exceededTransferLimit?: boolean;
  } = await res.json();
  if (!Array.isArray(result.features) || result.error)
    throw Error("Layer unavailable");
  const items = result.features
    .slice(0, 500)
    .map((x) => parseReference(key, x))
    .filter((x): x is Reference => x !== null);
  return {
    items,
    partial:
      Boolean(result.exceededTransferLimit) || result.features.length > 500,
  };
}
