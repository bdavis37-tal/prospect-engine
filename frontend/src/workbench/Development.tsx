import { useMemo, useState } from "react";
import type {
  AnalysisResult,
  Basin,
  FrontierPoint,
  PortfolioInput,
  Prospect,
  ScenarioResult,
} from "../types/api.generated";
import { money, friendly, download, percent } from "./api";
import { basins, newProspect } from "./defaults";
import { Decision } from "./Results";
import {
  closestPair,
  planTag,
  validGroup,
  opportunities,
  distance,
  conflicts,
  drillCase,
  economics,
  isOffshore,
  screen,
  validSite,
  validTerms,
  type Terms,
  type Site,
} from "./groupEconomics";
import { sources, type PickedSite } from "./referenceLayers";
import { FieldMap } from "./FieldMap";
import "./development.css";

export type Plan = { ids: string[]; terms: Terms };
type Props = {
  input: PortfolioInput;
  analysis: AnalysisResult | null;
  point: FrontierPoint | null;
  scenario?: ScenarioResult;
  publicSample: boolean;
  plan: Plan | null;
  onPlan: (p: Plan) => void;
  onOpen: (id: string) => void;
  onCopy: (copy: PortfolioInput) => void;
  onAdd: (p: Prospect) => void;
  onScenario: (name: string) => void;
  busy: boolean;
};
const wholeDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
}).format;
const fmt = (d: number) =>
  d.toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: d >= 10 ? 1 : 2,
  }) + " mi";
function number(v: string) {
  return v === "" ? NaN : Number(v);
}
function hintDistance(a: Site, b: Site) {
  return fmt(distance(a, b));
}
function defaultPlan(sites: Prospect[]): Plan {
  const pair = closestPair(sites);
  return {
    ids: pair.map((p) => p.prospect_id),
    terms: {
      share: 60,
      lineCost: pair.some(isOffshore) ? 2000000 : 150000,
      hubCost: 0,
      extraLength: 20,
      network: false,
    },
  };
}
function Assumptions({
  terms,
  onChange,
}: {
  terms: Terms;
  onChange: (t: Terms) => void;
}) {
  const inputs = [
    ["share", "Satellite facility cost avoided (%)", 100],
    ["lineCost", "Connection cost ($/mi)", 1e9],
    ["hubCost", "Hub expansion ($)", 1e12],
    ["extraLength", "Extra route length (%)", 500],
  ] as const;
  return (
    <details className="cost-form">
      <summary>Cost assumptions</summary>
      <p>
        Example inputs in gross USD. Replace them with engineering estimates.
        The hub retains its facilities. Other sites retain the unshared fraction
        and pay for their incoming link.
      </p>
      <div className="form-grid">
        {inputs.map(([k, label, max]) => (
          <label className="field" key={k}>
            <span>{label}</span>
            <input
              type="number"
              min="0"
              step="any"
              max={max}
              value={Number.isFinite(terms[k]) ? terms[k] : ""}
              onChange={(e) =>
                onChange({ ...terms, [k]: number(e.target.value) })
              }
            />
          </label>
        ))}
      </div>
    </details>
  );
}

export default function Development({
  input,
  analysis,
  point,
  scenario,
  publicSample,
  plan,
  onPlan,
  onOpen,
  onCopy,
  onAdd,
  onScenario,
  busy,
}: Props) {
  const prospects = useMemo(
    () => input.prospects.filter(validSite),
    [input.prospects],
  );
  const initial = useMemo(() => defaultPlan(prospects), [prospects]);
  const { ids, terms } = plan ?? initial;
  const group = useMemo(
    () => ids.flatMap((id) => prospects.filter((p) => p.prospect_id === id)),
    [ids, prospects],
  );
  const hub = group[0];
  const [radius, setRadius] = useState(
    initial.ids.length && prospects.some(isOffshore) ? 50 : 10,
  );
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<PickedSite | null>(null);
  const [basin, setBasin] = useState<Basin>(
    prospects[0]?.basin ?? "generic_onshore_us",
  );
  const [zoomTo, move] = useState<{ sites: Site[] } | null>(null);
  const setZoomTo = (target: { sites: Site[] }) => {
    move(target);
    document
      .querySelector(".field-cartography")
      ?.scrollIntoView({ block: "nearest" });
  };
  const [error, setError] = useState("");
  const choose = (items: Prospect[]) => {
    setError("");
    onPlan({ ids: items.map((p) => p.prospect_id), terms });
  };
  const toggle = (id: string) => {
    const p = prospects.find((p) => p.prospect_id === id);
    if (!p) return;
    choose(group.includes(p) ? group.filter((q) => q !== p) : [...group, p]);
  };
  const setHub = (id: string) => {
    const p = prospects.find((q) => q.prospect_id === id);
    if (p) choose([p, ...group.filter((q) => q !== p)]);
  };
  const pairs = useMemo(
    () => opportunities(input, prospects, terms, radius),
    [input, prospects, terms, radius],
  );
  const costs = useMemo(() => screen(group, terms), [group, terms]);
  const alreadyShared = group.some((p) => p.notes?.includes(planTag));
  const ok =
    !alreadyShared &&
    group.length >= 2 &&
    validTerms(terms) &&
    validGroup(group);
  const econ =
    ok && scenario && point
      ? economics(group, scenario, point, costs.delta)
      : null;
  const conflict = conflicts(input, group);
  const mixed = new Set(group.map(isOffshore)).size > 1;
  const problems = [
    mixed
      ? "This group mixes onshore and offshore sites. Model separate systems."
      : "",
    new Set(group.map((p) => p.hydrocarbon_type)).size > 1
      ? "Different fluid types may require separate handling."
      : "",
    costs.links.some((l) => l.miles < 0.001)
      ? "Some sites share coordinates. Verify positions before estimating links."
      : "",
    group.some(
      (p) => p.lease_expiry_years != null && p.lease_expiry_years < 1.5,
    )
      ? "At least one lease has less than 18 months remaining."
      : "",
    group.some((p) => p.water_depth_ft != null)
      ? "Check depth, pressure and subsea tie-in requirements."
      : "",
    conflict,
  ].filter(Boolean);
  const ranked = useMemo(
    () =>
      prospects
        .slice()
        .sort((a, b) =>
          hub
            ? distance(hub, a) - distance(hub, b)
            : a.name.localeCompare(b.name),
        ),
    [prospects, hub],
  );
  const nearby = ranked.filter((p) => hub && distance(hub, p) <= radius);
  const filtered = ranked.filter((p) =>
    (p.name + " " + friendly(p.basin))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const index = (p: Prospect) => prospects.indexOf(p) + 1;
  const exportPlan = () => {
    const design = {
      type: "FeatureCollection",
      name: input.name,
      method:
        "Great-circle screening distances, not engineered routes. Gross USD per link and net USD totals. No reoptimization.",
      model: analysis?.model_version,
      input_hash: analysis?.input_hash,
      scenario: scenario?.scenario_name,
      allocation: point?.allocation,
      terms,
      hubId: hub.prospect_id,
      netFacilitySavings: costs.delta,
      netStandalone: costs.standalone,
      netShared: costs.shared,
      economics: econ,
      features: [
        ...costs.changes.map(({ p, cost }) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [p.longitude, p.latitude] },
          properties: {
            id: p.prospect_id,
            name: p.name,
            role: p === hub ? "hub" : "satellite",
            workingInterest: p.working_interest,
            assumptionSource: p.assumption_source,
            existingGrossFacilityCost: p.facility_cost,
            proposedGrossFacilityCost: cost,
          },
        })),
        ...costs.links.map((l) => ({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [l.from.longitude, l.from.latitude],
              [l.to.longitude, l.to.latitude],
            ],
          },
          properties: {
            from: l.from.prospect_id,
            to: l.to.prospect_id,
            straightMiles: l.miles,
            estimatedMiles: l.miles * (1 + terms.extraLength / 100),
          },
        })),
      ],
    };
    download(
      "development-case.geojson",
      JSON.stringify(design, null, 2),
      "application/geo+json",
    );
  };
  const addSite = () => {
    if (!picked || input.prospects.length >= 40) return;
    const p = newProspect(basin);
    const source = picked.source
      ? sources[picked.source].by + " / " + picked.name
      : "User map pin";
    const site = {
      ...p,
      name: (picked.source
        ? picked.name
        : "Map prospect " + (input.prospects.length + 1)
      ).slice(0, 120),
      latitude: picked.latitude,
      longitude: picked.longitude,
      assumption_source: (
        source +
        " · Approximate point only. " +
        p.assumption_source
      ).slice(0, 500),
    };
    onPlan({
      terms,
      ids: [...group.map((p) => p.prospect_id), site.prospect_id],
    });
    setPicked(null);
    onAdd(site);
  };
  return (
    <div className="studio">
      <div className="section-head studio-head">
        <div>
          <h1>Field development</h1>
          <p>
            Choose prospects to share a hub. Click the map to measure a new
            site.
          </p>
        </div>
        <div className="actions">
          <button
            onClick={() => {
              const pair = closestPair(prospects);
              choose(pair);
              setZoomTo({ sites: pair });
            }}
            disabled={prospects.length < 2}
          >
            Closest pair
          </button>
          <button disabled={!ok} onClick={exportPlan}>
            Export GeoJSON
          </button>
        </div>
      </div>
      {prospects.length < input.prospects.length && (
        <div role="alert" className="stale-banner">
          Excluded invalid coordinates or latitudes outside the map projection.
          Review prospect inputs.
        </div>
      )}
      <div className="regional-layout">
        <div className="cart-column">
          <FieldMap
            prospects={prospects}
            group={group}
            links={costs.links}
            point={point}
            publicSample={publicSample}
            picked={picked}
            onPick={setPicked}
            onToggle={toggle}
            onDetour={
              alreadyShared
                ? undefined
                : (extraLength) =>
                    onPlan({ ids, terms: { ...terms, extraLength } })
            }
            zoomTo={zoomTo}
            radius={radius}
          />
          {picked && (
            <section className="panel picked-site" aria-label="Pinned location">
              <div className="section-head">
                <h2>{picked.name}</h2>
                <button onClick={() => setPicked(null)}>Clear pin</button>
              </div>
              <p>
                {picked.detail} {picked.source && sources[picked.source].by} ·{" "}
                {picked.latitude.toFixed(5)}, {picked.longitude.toFixed(5)}{" "}
                {hub && (
                  <strong>
                    {" "}
                    · {hintDistance(hub, picked)} from {hub.name}
                  </strong>
                )}
              </p>
              <p className="muted">
                The pin marks a reference point. Adding a prospect uses
                illustrative basin costs and volumes. Verify these before
                running.
              </p>
              <div className="actions">
                <label>
                  Benchmark basin{" "}
                  <select
                    value={basin}
                    onChange={(e) => setBasin(e.target.value as Basin)}
                  >
                    {basins.map((b) => (
                      <option key={b} value={b}>
                        {friendly(b)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="primary"
                  onClick={addSite}
                  disabled={busy || input.prospects.length >= 40}
                >
                  {input.prospects.length >= 40
                    ? "40 prospects reached"
                    : "Add to draft"}
                </button>
              </div>
            </section>
          )}
          <div className="proximity">
            <label>
              Near hub{" "}
              <select
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
              >
                {[1, 2, 5, 10, 20, 30, 50, 100, 200].map((n) => (
                  <option value={n} key={n}>
                    {n} mi
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={!hub || nearby.length < 2}
              onClick={() => {
                const sites = [hub, ...nearby.filter((p) => p !== hub)];
                choose(sites);
                setZoomTo({ sites });
              }}
            >
              Select nearby ({Math.max(0, nearby.length - 1)})
            </button>
            <button
              onClick={() => choose([])}
              disabled={!hub}
              className="text-button"
            >
              Clear selection
            </button>
          </div>
        </div>

        <section
          className="panel business-case"
          aria-label="Shared development estimate"
        >
          <div className="section-head">
            <h2>Shared development</h2>
            <span className="group-count">{group.length} selected</span>
          </div>
          <label className="hub-select">
            Hub{" "}
            <select
              value={hub?.prospect_id ?? ""}
              onChange={(e) => setHub(e.target.value)}
            >
              <option value="" disabled>
                Choose a site
              </option>
              {prospects.map((p) => (
                <option value={p.prospect_id} key={p.prospect_id}>
                  {index(p)} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="route-tabs">
            {[false, true].map((n) => (
              <button
                key={String(n)}
                aria-pressed={terms.network === n}
                onClick={() => onPlan({ ids, terms: { ...terms, network: n } })}
              >
                {n ? "Shortest network" : "Direct to hub"}
              </button>
            ))}
          </div>
          {group.length < 2 ? (
            <p className="case-hint">
              {hub
                ? "Add a second field to compare shared and standalone costs."
                : "Select a hub, then add nearby fields."}
            </p>
          ) : (
            <>
              <div className="link-list" aria-label="Connection lengths">
                {costs.links.map((l) => (
                  <div key={l.to.prospect_id}>
                    <span>
                      {index(l.from)} → {index(l.to)} · {l.to.name}
                    </span>
                    <strong>{fmt(l.miles)}</strong>
                    <button
                      aria-label={"Remove " + l.to.name + " from group"}
                      className="text-button"
                      onClick={() => toggle(l.to.prospect_id)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              {alreadyShared ? (
                <p className="case-warning">
                  This group already includes shared costs. Open the original
                  portfolio to compare a different design.
                </p>
              ) : ok ? (
                <>
                  <div className="case-result" aria-live="polite">
                    <span>
                      Estimated net capital{" "}
                      {costs.delta >= 0 ? "saved" : "added"}
                    </span>
                    <strong className={costs.delta < 0 ? "negative" : ""}>
                      {money(Math.abs(costs.delta))}
                    </strong>
                    <span>
                      {fmt(costs.miles)} straight-line · {fmt(costs.routed)}{" "}
                      estimated build
                    </span>
                  </div>
                  <dl className="costs">
                    {econ && (
                      <div>
                        <dt>Drill group vs. allocation · NPV</dt>
                        <dd
                          className={econ.change < 0 ? "negative" : "positive"}
                        >
                          {econ.change > 0 ? "+" : ""}
                          {money(econ.change)}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Avoided facilities</dt>
                      <dd>{money(costs.savings)}</dd>
                    </div>
                    <div>
                      <dt>Lines + hub upgrade</dt>
                      <dd>{money(costs.line + costs.expansion)}</dd>
                    </div>
                    <div>
                      <dt>Break-even line cost</dt>
                      <dd>
                        {costs.breakEven === null
                          ? "No threshold"
                          : money(costs.breakEven) + "/mi"}
                      </dd>
                    </div>
                  </dl>
                  <p className="muted">
                    Illustrative · {terms.share}% avoided ·{" "}
                    {money(terms.lineCost)}/mi · +{terms.extraLength}% length
                  </p>
                </>
              ) : (
                <p role="alert">
                  Review facility costs and working interests. Enter nonnegative
                  costs, 0–100% avoidance and 0–500% additional length.
                </p>
              )}
            </>
          )}
          <Assumptions
            terms={terms}
            onChange={(t) => {
              setError("");
              onPlan({ ids, terms: t });
            }}
          />
        </section>
      </div>
      {ok && (
        <section className="panel decision-brief">
          <div className="section-head">
            <div>
              <h2>Should these fields be developed together?</h2>
              <p>
                {costs.delta > 0
                  ? "Shared facilities outweigh connection costs."
                  : costs.delta < 0
                    ? "Connections and upgrades cost more than the facilities they replace."
                    : "Sharing breaks even on capital."}
                {econ &&
                  (econ.change < 0
                    ? " Drilling this group still trails the displayed allocation on expected NPV."
                    : econ.change > 0
                      ? " Group drilling improves expected NPV before risk and constraint checks."
                      : " Expected NPV matches the displayed allocation.")}
              </p>
            </div>
            <button
              className="primary"
              disabled={!!conflict || mixed || busy}
              onClick={() => {
                try {
                  onCopy(drillCase(input, group, terms));
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Create drill case
            </button>
          </div>
          <div className="business-grid">
            <div>
              <h3>Facilities and connections</h3>
              {(
                [
                  ["Separate", costs.standalone],
                  ["Shared", costs.shared],
                ] as const
              ).map(([name, value]) => (
                <div key={name} className="cost-bar">
                  <span>{name}</span>
                  <div>
                    <div
                      style={{
                        width:
                          (100 * value) /
                            Math.max(1, costs.standalone, costs.shared) +
                          "%",
                      }}
                    />
                  </div>
                  <strong>{money(value)}</strong>
                </div>
              ))}
              <p className="muted">
                Net of each site's working interest. Shared cost includes the
                hub, retained satellite facilities and new lines.
              </p>
              {terms.network && (
                <p>
                  {fmt(Math.max(0, costs.direct - costs.miles))} shorter than
                  direct links. This tree allows connections through other
                  prospects.
                </p>
              )}
              <p className="muted">
                Great-circle distances are a lower bound. Verify routes, rights
                of way, throughput, pressure, timing and processing
                compatibility.
              </p>
            </div>
            <div>
              <h3>
                Portfolio impact{scenario ? " · " + scenario.scenario_name : ""}
              </h3>
              {econ ? (
                <>
                  <dl className="costs">
                    <div>
                      <dt>Group NPV at displayed decisions</dt>
                      <dd>{wholeDollars(econ.priorNpv)}</dd>
                    </div>
                    <div>
                      <dt>Drill separately</dt>
                      <dd>{wholeDollars(econ.drillNpv)}</dd>
                    </div>
                    <div>
                      <dt>Drill together</dt>
                      <dd>{wholeDollars(econ.sharedNpv)}</dd>
                    </div>
                    <div>
                      <dt>Expected NPV change</dt>
                      <dd className={econ.change < 0 ? "negative" : "positive"}>
                        {wholeDollars(econ.change)}
                      </dd>
                    </div>
                    <div>
                      <dt>
                        {econ.remaining < 0
                          ? "Budget shortfall"
                          : "Budget left"}
                      </dt>
                      <dd className={econ.remaining < 0 ? "negative" : ""}>
                        {money(Math.abs(econ.remaining))}
                      </dd>
                    </div>
                  </dl>
                  <p className="muted">
                    Other decisions stay fixed. Upfront net savings change NPV
                    one for one. Production and operating costs are unchanged.
                    Rerun to test risk and constraints.
                  </p>
                </>
              ) : (
                <p>
                  Run analysis on these inputs to compare the drill case against
                  the portfolio across price scenarios.
                </p>
              )}
            </div>
          </div>
          {analysis && scenario && (
            <div className="stress-grid">
              {analysis.scenario_comparison.scenario_results.map((s) => {
                const baseline =
                  s === scenario && point
                    ? point
                    : s.optimization_result.recommended_portfolio;
                const impact = economics(group, s, baseline, costs.delta);
                return (
                  impact && (
                    <button
                      key={s.scenario_name}
                      aria-pressed={s === scenario}
                      onClick={() => {
                        if (s !== scenario) onScenario(s.scenario_name);
                      }}
                    >
                      <span>{s.scenario_name}</span>
                      <strong
                        className={impact.change < 0 ? "negative" : "positive"}
                      >
                        {impact.change > 0 ? "+" : ""}
                        {money(impact.change)}
                      </strong>
                      <small>
                        {impact.remaining < 0
                          ? money(-impact.remaining) + " over budget"
                          : "Within budget"}
                      </small>
                    </button>
                  )
                );
              })}
            </div>
          )}
          {analysis && (
            <p className="muted">
              Each change compares drilling together with that scenario's
              recommendation, or the displayed alternative for the active
              scenario. Selecting another price deck resets the frontier
              selection.
            </p>
          )}
          {problems.map((t) => (
            <p className="case-warning" key={t}>
              {t}
            </p>
          ))}
          {error && <p role="alert">{error}</p>}
          <p className="muted">
            Create drill case makes a separate draft with these facility costs
            and required drilling decisions. The original stays unchanged. Run
            the copy to see how the rest of the portfolio adjusts.
          </p>
        </section>
      )}
      {prospects.length > 2 && (
        <section className="panel opportunities">
          <div className="section-head">
            <div>
              <h2>Compare nearby pairs</h2>
              <p>
                Within {radius} miles across this portfolio. Ranked by net
                capital saved, using the lower-cost hub direction. Only
                same-fluid, same-setting pairs compatible with drill mandates
                are shown.
              </p>
            </div>
          </div>
          {pairs.length === 0 ? (
            <p>Try a wider radius or review your assumptions.</p>
          ) : (
            <div className="pair-options">
              {pairs.slice(0, 3).map((pair) => {
                const [a, b] = pair.group;
                const metric =
                  scenario && point
                    ? economics(pair.group, scenario, point, pair.delta)
                    : null;
                return (
                  <button
                    key={a.prospect_id + "|" + b.prospect_id}
                    aria-pressed={
                      group.length === 2 && hub === a && group[1] === b
                    }
                    onClick={() => {
                      choose(pair.group);
                      setZoomTo({ sites: pair.group });
                    }}
                  >
                    <span>
                      {a.name} → {b.name}
                    </span>
                    <strong
                      className={pair.delta >= 0 ? "positive" : "negative"}
                    >
                      {money(Math.abs(pair.delta))}{" "}
                      {pair.delta >= 0 ? "saved" : "added"}
                    </strong>
                    <small>
                      {fmt(pair.miles)}
                      {metric ? " · NPV change " + money(metric.change) : ""}
                    </small>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}
      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Nearby prospects</h2>
            <p>
              Ordered by distance to the hub. Open a name for assumptions and
              evidence.
            </p>
          </div>
          <input
            aria-label="Filter locations"
            placeholder="Find prospect or basin"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="table-scroll">
          <table className="nearby-table">
            <thead>
              <tr>
                <th>Group</th>
                <th>Prospect</th>
                <th>From hub</th>
                <th>Decision</th>
                <th>Gross facilities</th>
                <th>Interest</th>
                <th>P50 resource</th>
                <th>Water depth</th>
                <th>Lease left</th>
                <th>Coordinates</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr
                  key={p.prospect_id}
                  className={group.includes(p) ? "in-group" : ""}
                >
                  <td>
                    <label>
                      <input
                        type="checkbox"
                        aria-label={"Include " + p.name}
                        checked={group.includes(p)}
                        onChange={() => toggle(p.prospect_id)}
                      />{" "}
                      {index(p)}
                    </label>
                  </td>
                  <td>
                    <button
                      className="text-button"
                      onClick={() => onOpen(p.prospect_id)}
                    >
                      {p.name}
                    </button>
                    <small>
                      {friendly(p.basin)} · {p.hydrocarbon_type}
                    </small>
                  </td>
                  <td>
                    {hub === p ? "Hub" : hub ? hintDistance(hub, p) : "—"}
                    <button
                      className="text-button"
                      onClick={() => setZoomTo({ sites: hub ? [p, hub] : [p] })}
                    >
                      Locate
                    </button>
                  </td>
                  <td>
                    {point ? (
                      <Decision value={point.allocation[p.prospect_id]} />
                    ) : (
                      "Draft"
                    )}
                  </td>
                  <td>{money(p.facility_cost)}</td>
                  <td>{percent(p.working_interest)}</td>
                  <td>
                    {p.resource_estimate.p50} {p.resource_estimate.unit}
                  </td>
                  <td>
                    {p.water_depth_ft == null ? "—" : p.water_depth_ft + " ft"}
                  </td>
                  <td>
                    {p.lease_expiry_years == null
                      ? "—"
                      : p.lease_expiry_years + " yr"}
                  </td>
                  <td>
                    {p.latitude.toFixed(4)}, {p.longitude.toFixed(4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && <p>No matching prospects.</p>}
      </section>
      {group.length >= 2 && (
        <details className="panel">
          <summary>All pairwise distances · miles</summary>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Prospect</th>
                  {group.map((p) => (
                    <th key={p.prospect_id}>{index(p)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.map((p) => (
                  <tr key={p.prospect_id}>
                    <th>
                      {index(p)} · {p.name}
                    </th>
                    {group.map((q) => (
                      <td key={q.prospect_id}>
                        {q === p ? "—" : distance(p, q).toFixed(2)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
