import { it, expect, describe } from "vitest";
import { newPortfolio, newProspect } from "./defaults";
import {
  opportunities,
  distance,
  closestPair,
  connect,
  screen,
  drillCase,
  conflicts,
  validTerms,
  economics,
  type Terms,
} from "./groupEconomics";
import { queryUrl, parseReference } from "./referenceLayers";
import type { AnalysisResult, Prospect } from "../types/api.generated";
import demo from "../data/demos/permian/analysis.json";

const p = (id: string, lon: number, wi = 1): Prospect => ({
  ...newProspect(),
  name: id,
  prospect_id: id,
  latitude: 0,
  longitude: lon,
  working_interest: wi,
  facility_cost: 1e6,
});
const a = p("a", 0),
  b = p("b", 1, 0.5),
  c = p("c", 2);
const trio = [a, b, c];
const terms: Terms = {
  share: 60,
  lineCost: 2000,
  extraLength: 25,
  hubCost: 50000,
  network: false,
};
describe("regional development", () => {
  it("measures surface miles, including across the date line", () => {
    expect(distance(a, b)).toBeCloseTo(69.093, 2);
    expect(distance(a, a)).toBe(0);
    expect(distance(p("e", 179.5), p("w", -179.5))).toBeCloseTo(
      distance(a, b),
      8,
    );
    expect(closestPair([c, a, b])).toHaveLength(2);
  });
  it("compares a direct hub with a minimum spanning tree and preserves co-located sites", () => {
    const direct = screen(trio, terms),
      tree = screen(trio, { ...terms, network: true });
    expect(tree.links.map((l) => l.from.name)).toEqual(["a", "b"]);
    expect(tree.miles / direct.miles).toBeCloseTo(2 / 3);
    expect(tree.routed).toBeCloseTo(tree.miles * 1.25);
    expect(connect([a, p("d", 0)], true)[0].miles).toBe(0);
    expect(screen([a, p("d", 0)], terms).breakEven).toBeNull();
  });
  it("uses the inbound owner's working interest and crosses zero at break-even", () => {
    const s = screen(trio, terms);
    expect(s.standalone).toBe(2500000);
    expect(s.savings).toBe(900000);
    expect(s.line).toBeCloseTo(2000 * 1.25 * distance(a, b) * 2.5);
    expect(s.expansion).toBe(50000);
    expect(
      screen(trio, { ...terms, lineCost: s.breakEven! }).delta,
    ).toBeCloseTo(0);
    expect(screen(trio, { ...terms, lineCost: 1000000 }).delta).toBeLessThan(0);
    expect(validTerms({ ...terms, share: 101 })).toBe(false);
    expect(validTerms({ ...terms, extraLength: NaN })).toBe(false);
  });
  it("keeps the source case intact and charges shared costs once", () => {
    const input = { ...newPortfolio(), prospects: [...trio, p("other", 3)] };
    const snapshot = JSON.stringify(input);
    const copy = drillCase(input, trio, terms);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(copy.constraints.fixed_decisions).toEqual({
      a: "drill",
      b: "drill",
      c: "drill",
    });
    expect(copy.prospects[3]).toEqual(input.prospects[3]);
    expect(
      copy.prospects
        .slice(0, 3)
        .reduce((n, p) => n + p.facility_cost * p.working_interest, 0),
    ).toBeCloseTo(screen(trio, terms).shared);
    expect(conflicts(copy, copy.prospects.slice(0, 2))).toMatch(/already/);
    input.constraints.mandatory_defer = ["b"];
    expect(() => drillCase(input, trio, terms)).toThrow();
  });
  it("changes only the group's decisions, including the comparison against a frontier alternative", () => {
    const analysis = demo as unknown as AnalysisResult;
    const scenario = analysis.scenario_comparison.scenario_results[0];
    const alt = scenario.optimization_result.efficient_frontier[0];
    const group = analysis.input.prospects.slice(0, 2);
    const metric = economics(group, scenario, alt, 1000)!;
    const chosen = scenario.prospect_results
      .slice(0, 2)
      .map((r) => r.decision_comparison.options[alt.allocation[r.prospect_id]]);
    expect(metric.change).toBeCloseTo(
      metric.drillNpv + 1000 - chosen[0].expected_npv - chosen[1].expected_npv,
    );
    expect(metric.remaining).toBeCloseTo(
      alt.capital_remaining +
        chosen[0].capital_required +
        chosen[1].capital_required -
        metric.capital +
        1000,
    );
  });
  it("limits external queries to rounded bounds and handles incomplete geometry", () => {
    const url = new URL(
      queryUrl("fields", {
        west: -104.1321,
        east: -102.2345,
        north: 31.2123,
        south: 30.494,
        zoom: 8,
      }),
    );
    expect(url.searchParams.get("geometry")).toBe(
      "-104.14,30.49,-102.23,31.22",
    );
    expect(url.searchParams.get("resultRecordCount")).toBe("500");
    expect(parseReference("fields", {})).toBeNull();
    expect(
      parseReference("platforms", {
        attributes: { COMPLEX_ID_NUM: 34 },
        geometry: { x: -92, y: 28 },
      })?.point,
    ).toEqual({ longitude: -92, latitude: 28 });
  });
});

it("compares both hub orientations, distance cutoffs and mandates", () => {
  const input = { ...newPortfolio(), prospects: [a, b, c] };
  expect(opportunities(input, input.prospects, terms, 50)).toHaveLength(0);
  const matches = opportunities(input, input.prospects, terms, 70);
  expect(matches).toHaveLength(2);
  expect(matches[0].group[0]).toBe(b);
  input.constraints.mandatory_defer = ["b"];
  expect(opportunities(input, input.prospects, terms, 70)).toHaveLength(0);
});
