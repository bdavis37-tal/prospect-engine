import { useState, useRef, useEffect, useCallback } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Prospect, FrontierPoint } from "../types/api.generated";
import { DECISION_LABELS } from "../lib/constants";
import { type Link, type Site, distance, isOffshore } from "./groupEconomics";
import {
  type PickedSite,
  type LayerName,
  type Extent,
  sources,
  referenceData,
} from "./referenceLayers";

const coords = (p: Site): L.LatLngTuple => [p.latitude, p.longitude];
const label = (name: string) => {
  const element = document.createElement("span");
  element.textContent = name;
  return element;
};
const mi = (x: number) => x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2) + " mi";
const bases = {
  local: "Offline",
  USGSTopo: "USGS topo",
  USGSImageryOnly: "USGS aerial",
};
type Base = keyof typeof bases;
function focus(map: L.Map, sites: Site[]) {
  if (sites.length === 0) {
    map.setView([33, -100], 5);
    return;
  }
  map.fitBounds(sites.map(coords), {
    padding: [46, 54],
    maxZoom: 13,
    animate: false,
  });
}
function PublicLayer({
  map,
  layer,
  extent,
  refresh,
  pick,
}: {
  map: L.Map;
  layer: LayerName;
  extent: Extent;
  refresh: number;
  pick: (p: PickedSite) => void;
}) {
  const [status, update] = useState("");
  const source = sources[layer];
  const [features, setFeatures] = useState<
    { name: string; locate: () => void }[]
  >([]);
  useEffect(() => {
    const controller = new AbortController();
    const group = L.layerGroup().addTo(map);
    setFeatures([]);
    if (extent.zoom < (layer === "platforms" ? 6 : 7)) {
      update("Zoom in to load");
      return () => {
        group.remove();
      };
    }
    update("Loading…");
    const timeout = window.setTimeout(() => controller.abort(), 24000);
    let active = true;
    const start = window.setTimeout(async () => {
      try {
        const { items, partial } = await referenceData(
          layer,
          extent,
          controller.signal,
        );
        if (!active) return;
        const locations = items.map((item) => {
          const opts = {
            color: source.color,
            weight: source.shape === "rings" ? 1.2 : 2.4,
            fillOpacity: 0.14,
            bubblingMouseEvents: false,
          };
          const path = item.point
            ? L.circleMarker(coords(item.point), {
                ...opts,
                radius: 4,
                fillOpacity: 0.75,
                color: "#703893",
              })
            : source.shape === "rings"
              ? L.polygon(item.coordinates, opts)
              : L.polyline(item.coordinates, opts);
          path.addTo(group).bindTooltip(label(item.name), { sticky: true });
          path.on("click", (e: L.LeafletMouseEvent) =>
            pick({
              name: item.name,
              detail: item.detail,
              source: layer,
              latitude: item.point?.latitude ?? e.latlng.lat,
              longitude: item.point?.longitude ?? e.latlng.lng,
            }),
          );
          return {
            name: item.name,
            locate: () => {
              const center =
                path instanceof L.CircleMarker
                  ? path.getLatLng()
                  : path.getCenter();
              pick({
                name: item.name,
                detail: item.detail,
                source: layer,
                latitude: center.lat,
                longitude: center.lng,
              });
              if (path instanceof L.CircleMarker)
                map.setView(center, Math.max(11, map.getZoom()), {
                  animate: false,
                });
              else
                map.fitBounds(path.getBounds(), {
                  padding: [35, 35],
                  maxZoom: 13,
                  animate: false,
                });
            },
          };
        });
        setFeatures(locations.sort((a, b) => a.name.localeCompare(b.name)));
        update(
          items.length +
            (partial ? " · partial, zoom in" : "") +
            " · " +
            new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
        );
      } catch {
        if (active) {
          group.clearLayers();
          update("Unavailable · retry");
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }, 350);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      group.remove();
    };
  }, [layer, extent, map, refresh, pick, source]);
  return (
    <span>
      <i style={{ background: source.color }} />
      <a href={source.url} target="_blank" rel="noreferrer">
        {source.by}
      </a>{" "}
      {status}
      {!!features.length && (
        <select
          aria-label={"Browse loaded " + source.label}
          value=""
          onChange={(e) => features[Number(e.target.value)]?.locate()}
        >
          <option value="" disabled>
            Find {source.label.toLowerCase()}
          </option>
          {features.map(({ name }, i) => (
            <option value={i} key={i}>
              {name}
            </option>
          ))}
        </select>
      )}
    </span>
  );
}

type Props = {
  prospects: Prospect[];
  group: Prospect[];
  links: Link[];
  radius: number;
  point: FrontierPoint | null;
  publicSample: boolean;
  picked: PickedSite | null;
  onPick: (p: PickedSite | null) => void;
  onToggle: (id: string) => void;
  onDetour?: (percent: number) => void;
  zoomTo: { sites: Site[] } | null;
};
export function FieldMap({
  prospects,
  group,
  links,
  point,
  publicSample,
  picked,
  onPick,
  onToggle,
  onDetour,
  zoomTo,
  radius,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [extent, setExtent] = useState<Extent | null>(null);
  const initial = useRef(prospects);
  const offshore = initial.current.some(isOffshore);
  const [base, setBase] = useState<Base>(publicSample ? "USGSTopo" : "local");
  const [layers, setLayers] = useState<LayerName[]>(
    publicSample ? [offshore ? "platforms" : "fields"] : [],
  );
  const [refresh, setRefresh] = useState(0);
  const [tiles, setTiles] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [ring, setRing] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [layersOpen, setLayersOpen] = useState(false);
  const [countyStatus, setCountyStatus] = useState("");
  const [ruler, setRuler] = useState<PickedSite[] | null>(null);
  const measuring = ruler !== null;
  // Map, marker and remote feature callbacks can outlive a tool change.
  const action = useRef<(site: PickedSite) => void>(onPick);
  action.current = measuring
    ? (p) => setRuler((path) => path && [...path, p])
    : onPick;
  const pick = useCallback((p: PickedSite) => action.current(p), []);
  const toggleRef = useRef(onToggle);
  toggleRef.current = onToggle;
  useEffect(() => {
    if (!container.current) return;
    const m = L.map(container.current, {
      preferCanvas: true,
      zoomControl: false,
      minZoom: 2,
      maxZoom: 18,
      zoomSnap: 0.25,
      scrollWheelZoom: false,
      attributionControl: false,
      worldCopyJump: true,
    });
    L.control.zoom({ position: "topleft" }).addTo(m);
    L.control.scale({ position: "bottomleft", maxWidth: 110 }).addTo(m);
    const report = () => {
      const box = m.getBounds();
      setExtent({
        west: box.getWest(),
        south: box.getSouth(),
        east: box.getEast(),
        north: box.getNorth(),
        zoom: m.getZoom(),
      });
      setZoom(m.getZoom());
    };
    const resize = new ResizeObserver(() =>
      m.invalidateSize({ animate: false }),
    );
    resize.observe(container.current);
    m.on("moveend", report);
    m.on("click", (e: L.LeafletMouseEvent) => {
      const latlng = e.latlng.wrap();
      pick({ latitude: latlng.lat, longitude: latlng.lng, name: "Map pin" });
    });
    const node = container.current;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        m.setZoomAround(
          m.mouseEventToContainerPoint(e),
          m.getZoom() + (e.deltaY < 0 ? 0.5 : -0.5),
        );
      }
    };
    node.addEventListener("wheel", wheel, { passive: false });
    focus(m, initial.current);
    setMap(m);
    return () => {
      resize.disconnect();
      node.removeEventListener("wheel", wheel);
      m.remove();
    };
  }, [pick]);
  useEffect(() => {
    if (map && zoomTo) focus(map, zoomTo.sites);
  }, [map, zoomTo]);
  useEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [expanded]);
  useEffect(() => {
    if (!map) return;
    let active = true;
    const backdrop = L.layerGroup().addTo(map);
    setCountyStatus("");
    import("./regionalBase")
      .then(({ drawRegion }) => {
        if (!active) return;
        const paint = () => drawRegion(map, backdrop);
        paint();
        map.on("moveend", paint);
        backdrop.once("remove", () => map.off("moveend", paint));
      })
      .catch(() => {
        if (active) setCountyStatus("Boundary data unavailable");
      });
    return () => {
      active = false;
      backdrop.remove();
    };
  }, [map]);
  useEffect(() => {
    if (!map) return;
    setTiles("");
    if (base === "local") return;
    const layer = L.tileLayer(
      "https://basemap.nationalmap.gov/arcgis/rest/services/" +
        base +
        "/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 18,
        maxNativeZoom: base === "USGSTopo" ? 16 : 18,
        opacity: base === "USGSTopo" ? 0.82 : 0.96,
        referrerPolicy: "no-referrer",
        updateWhenIdle: true,
      },
    );
    let errors = 0,
      loaded = 0;
    layer.on("loading", () => {
      loaded = 0;
      errors = 0;
      setTiles("Loading USGS…");
    });
    layer.on("tileload", () => {
      loaded++;
      setTiles("");
    });
    layer.on("tileerror", () => {
      errors++;
    });
    layer.on("load", () =>
      setTiles(
        errors
          ? loaded
            ? "Some tiles unavailable"
            : "USGS offline · showing local map"
          : "",
      ),
    );
    layer.addTo(map);
    return () => {
      layer.remove();
    };
  }, [map, base, refresh]);

  useEffect(() => {
    if (!map) return;
    const markers = L.layerGroup().addTo(map);
    const used: L.Point[] = [];
    const ordered = [...group, ...prospects.filter((p) => !group.includes(p))];
    if (ring && group.length)
      L.circle(coords(group[0]), {
        radius: radius * 1609.344,
        weight: 1.5,
        dashArray: "6 5",
        color: "#136d88",
        fillOpacity: 0.07,
        interactive: false,
      }).addTo(markers);
    for (const { from, to, miles } of links) {
      const path = [coords(from), coords(to)];
      L.polyline(path, {
        interactive: false,
        weight: 7,
        color: "white",
        opacity: 0.92,
      }).addTo(markers);
      const segment = L.polyline(path, {
        interactive: false,
        weight: 3.5,
        color: "#067866",
      }).addTo(markers);
      if (
        map
          .latLngToLayerPoint(path[0])
          .distanceTo(map.latLngToLayerPoint(path[1])) > 87
      )
        segment.bindTooltip(label(mi(miles)), {
          permanent: true,
          direction: "center",
          className: "link-distance",
          opacity: 1,
        });
    }
    if (picked) {
      L.circleMarker(coords(picked), {
        radius: 8,
        fillOpacity: 1,
        color: "white",
        fillColor: "#d65c14",
        interactive: false,
      }).addTo(markers);
      if (group.length)
        L.polyline([coords(group[0]), coords(picked)], {
          color: "#a4470f",
          weight: 3,
          dashArray: "6 4",
          interactive: false,
        }).addTo(markers);
    }
    for (const p of ordered) {
      const index = prospects.indexOf(p) + 1;
      const hub = p === group[0],
        selected = group.includes(p),
        d = point?.allocation[p.prospect_id];
      const text = p.name + (d ? " · " + DECISION_LABELS[d] : "");
      const raw = map.latLngToLayerPoint(coords(p));
      let pos = raw;
      for (
        let i = 1;
        i <= 160 && used.some((pt) => pt.distanceTo(pos) < 32);
        i++
      ) {
        const r = 32 + Math.floor((i - 1) / 6) * 24;
        const angle = i * 2.4;
        pos = raw.add(L.point(r * Math.cos(angle), r * Math.sin(angle)));
      }
      used.push(pos);
      const pin = map.layerPointToLatLng(pos);
      if (!pos.equals(raw))
        L.polyline([coords(p), pin], {
          color: "#1a3353",
          dashArray: "2 3",
          weight: 1.5,
          interactive: false,
        }).addTo(markers);
      const icon = L.divIcon({
        className:
          "field-pin " +
          (hub ? "hub" : selected ? "member" : "candidate") +
          " " +
          (d ? "pin-" + d : ""),
        iconSize: [28, 28],
        html: String(index),
      });
      const marker = L.marker(pin, {
        icon,
        title: text,
        riseOnHover: true,
        zIndexOffset: selected ? 800 : 0,
      }).addTo(markers);
      const el = marker.getElement();
      el?.setAttribute(
        "aria-label",
        measuring
          ? "Measure at " + p.name
          : (selected ? "Remove " : "Add ") +
              p.name +
              (hub ? " (hub)" : "") +
              (selected ? " from " : " to ") +
              "map selection",
      );
      if (!measuring) el?.setAttribute("aria-pressed", String(selected));
      marker.bindTooltip(label(text), { direction: "top", offset: [0, -14] });
      const activate = () =>
        measuring
          ? pick({ name: p.name, latitude: p.latitude, longitude: p.longitude })
          : toggleRef.current(p.prospect_id);
      marker.on("click", activate);
      marker.on("keydown", (e: L.LeafletKeyboardEvent) => {
        if (e.originalEvent.key === "Enter" || e.originalEvent.key === " ") {
          e.originalEvent.preventDefault();
          activate();
        }
      });
    }
    return () => {
      markers.remove();
    };
  }, [
    map,
    prospects,
    group,
    links,
    point,
    zoom,
    picked,
    radius,
    ring,
    measuring,
    pick,
  ]);

  useEffect(() => {
    if (!map || !ruler?.length) return;
    const drawing = L.layerGroup().addTo(map);
    const color = "#b7490a";
    L.polyline(ruler.map(coords), {
      color,
      weight: 4,
      dashArray: "7 4",
      interactive: false,
    }).addTo(drawing);
    for (const site of ruler)
      L.circleMarker(coords(site), {
        color: "white",
        fillColor: color,
        fillOpacity: 1,
        weight: 2,
        radius: 6,
        interactive: false,
      }).addTo(drawing);
    return () => {
      drawing.remove();
    };
  }, [map, ruler, zoom]);
  const first = ruler?.[0],
    last = ruler?.[ruler.length - 1];
  const straight = first && last ? distance(first, last) : 0;
  const total =
    ruler?.reduce(
      (sum, p, i) => (i ? sum + distance(ruler[i - 1], p) : 0),
      0,
    ) ?? 0;
  const detour =
    straight > 0
      ? Math.max(0, Math.round((total / straight - 1) * 1000) / 10)
      : null;
  const matches =
    group.length === 2 &&
    first &&
    last &&
    group.every((p) => distance(p, first) === 0 || distance(p, last) === 0);
  return (
    <section
      className={"field-cartography" + (expanded ? " map-expanded" : "")}
      aria-label="Regional map controls"
    >
      <div className="cart-tools">
        <button onClick={() => map && focus(map, prospects)}>Fit all</button>
        <button
          onClick={() => map && focus(map, group)}
          disabled={!group.length}
        >
          Fit group
        </button>
        <button
          onClick={() => setRing(!ring)}
          aria-pressed={ring}
          disabled={!group.length}
        >
          {radius} mi radius
        </button>
        <button
          aria-expanded={layersOpen}
          onClick={() => setLayersOpen(!layersOpen)}
        >
          Layers ({layers.length})
        </button>
        <button
          aria-pressed={measuring}
          onClick={() => {
            onPick(null);
            setRuler(measuring ? null : []);
          }}
        >
          {measuring ? "Done" : "Measure"}
        </button>
        <button onClick={() => setExpanded(!expanded)}>
          {expanded ? "Exit full map" : "Full map"}
        </button>
      </div>
      {layersOpen && (
        <div className="layer-picker">
          <label>
            Basemap{" "}
            <select
              value={base}
              onChange={(e) => setBase(e.target.value as Base)}
            >
              {Object.entries(bases).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          {(Object.keys(sources) as LayerName[]).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={layers.includes(k)}
                onChange={() =>
                  setLayers(
                    layers.includes(k)
                      ? layers.filter((l) => l !== k)
                      : [...layers, k],
                  )
                }
              />
              {sources[k].label}
            </label>
          ))}
          <button
            onClick={() => {
              setLayers([]);
              setBase("local");
            }}
          >
            Go offline
          </button>
          <span>
            Online layers send the visible map area to USGS, DOE or BOEM. Public
            outlines indicate documented fields. They do not establish reserves,
            operating status or available capacity.
          </span>
        </div>
      )}
      {ruler && (
        <div className="map-ruler">
          <div role="status">
            {ruler.length < 2 ? (
              first ? (
                "From " + first.name + " · Choose another point."
              ) : (
                "Click pins, public features or the map to trace a route."
              )
            ) : (
              <>
                <strong>{mi(total)} traced</strong> · {mi(straight)} direct
                {detour !== null && " · +" + detour + "%"}
                <small>
                  {first?.name} → {last?.name} · {ruler.length} points
                </small>
              </>
            )}
          </div>
          {matches && onDetour && detour !== null && detour <= 500 && (
            <button
              onClick={() => {
                onDetour(detour);
                setRuler(null);
              }}
            >
              Use {detour}% extra length
            </button>
          )}
          <button
            disabled={!ruler.length}
            onClick={() => setRuler(ruler.slice(0, -1))}
          >
            Undo point
          </button>
          <button disabled={!ruler.length} onClick={() => setRuler([])}>
            Reset ruler
          </button>
        </div>
      )}
      <div
        ref={container}
        role="region"
        aria-label="Interactive prospect map"
        className="regional-canvas"
        data-measuring={measuring}
      />
      <div className="field-legend">
        <span>
          <i className="dot hub" />
          Hub {group.length ? "· " + group[0].name : ""}
        </span>
        <span>
          <i className="dot member" />
          Selected
        </span>
        <span>
          <i className="dot candidate" />
          Prospect
        </span>
        <span className="map-credit">
          {base !== "local" && (
            <>
              <a
                href="https://www.usgs.gov/the-national-map-data-delivery"
                target="_blank"
                rel="noreferrer"
              >
                USGS National Map
              </a>{" "}
              ·{" "}
            </>
          )}
          <a
            href="https://github.com/topojson/us-atlas"
            target="_blank"
            rel="noreferrer"
          >
            US Census 2017
          </a>{" "}
          ·{" "}
          <a href="https://leafletjs.com/" target="_blank" rel="noreferrer">
            Leaflet
          </a>
        </span>
      </div>
      <div className="map-sources" aria-live="polite">
        {tiles || countyStatus}
        {map &&
          extent &&
          layers.map((k) => (
            <PublicLayer
              map={map}
              key={k}
              layer={k}
              extent={extent}
              refresh={refresh}
              pick={pick}
            />
          ))}
        {base !== "local" || layers.length > 0 ? (
          <button
            className="text-button"
            onClick={() => setRefresh((r) => r + 1)}
          >
            Refresh layers
          </button>
        ) : (
          <span>Local boundaries · No external requests</span>
        )}
      </div>
      {expanded && (
        <div className="map-full-note">
          {group.length} selected · {links.map((l) => mi(l.miles)).join(" + ")}{" "}
          {picked && " · " + picked.name + " pinned"} · Exit full map for costs
          and details.
        </div>
      )}
    </section>
  );
}
