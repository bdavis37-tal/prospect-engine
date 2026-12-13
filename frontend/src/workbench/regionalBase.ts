import * as L from "leaflet";
import atlas from "us-atlas/counties-10m.json?raw";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
const topology = JSON.parse(atlas) as Topology<{
  states: GeometryCollection;
  counties: GeometryCollection;
}>;
const states = feature(topology, topology.objects.states);
const counties = feature(topology, topology.objects.counties).features.map(
  (item) => {
    const g = L.geoJSON(item);
    return {
      item,
      bounds: g.getBounds(),
      name: String((item.properties as { name?: string })?.name ?? ""),
    };
  },
);
export function drawRegion(map: L.Map, group: L.LayerGroup) {
  if (!map.getPane("boundaries")) {
    const pane = map.createPane("boundaries");
    pane.style.zIndex = "150";
    pane.style.pointerEvents = "none";
  }
  group.clearLayers();
  const opts = { pane: "boundaries", interactive: false };
  L.geoJSON(states, {
    ...opts,
    style: {
      ...opts,
      color: "#778e9e",
      weight: 1.65,
      fillOpacity: 1,
      fillColor: "#eef0e3",
    },
  }).addTo(group);
  if (map.getZoom() < 6) return;
  const view = map.getBounds();
  const labels: L.Point[] = [];
  for (const { item, bounds, name } of counties) {
    if (!view.intersects(bounds)) continue;
    L.geoJSON(item, {
      ...opts,
      style: { ...opts, color: "#a6b4ae", weight: 0.8, fill: false },
    }).addTo(group);
    const center = bounds.getCenter(),
      pt = map.latLngToLayerPoint(center);
    if (
      !name ||
      !view.contains(center) ||
      labels.some((p) => Math.abs(p.x - pt.x) < 88 && Math.abs(p.y - pt.y) < 42)
    )
      continue;
    labels.push(pt);
    const span = document.createElement("span");
    span.textContent = name;
    L.marker(center, {
      ...opts,
      keyboard: false,
      icon: L.divIcon({
        className: "county-name",
        html: span,
        iconSize: [100, 16],
      }),
    }).addTo(group);
  }
}
