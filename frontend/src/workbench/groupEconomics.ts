import type {
  PortfolioInput,
  Prospect,
  ScenarioResult,
  FrontierPoint,
} from "../types/api.generated";

export type Site = Pick<Prospect, "latitude" | "longitude">;
export type Terms = {
  share: number;
  lineCost: number;
  extraLength: number;
  hubCost: number;
  network: boolean;
};
export type Link = { from: Prospect; to: Prospect; miles: number };
export const isOffshore = (p: Prospect) =>
  p.basin.startsWith("gom_") || (p.water_depth_ft ?? 0) > 0;
export const validSite = (p: Site) =>
  Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) &&
  Math.abs(p.latitude) <= 85.05112878 &&
  Math.abs(p.longitude) <= 180;
export function distance(a: Site, b: Site) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.sqrt(Math.min(1, Math.max(h, 0))));
}
export function closestPair(group: Prospect[]) {
  let pair = group.slice(0, 2),
    min = Infinity;
  group.forEach((p, i) =>
    group.slice(i + 1).forEach((q) => {
      const length = distance(p, q);
      if (length < min) {
        min = length;
        pair = [p, q];
      }
    }),
  );
  return pair;
}

// Prim's algorithm grows a minimum spanning tree from the chosen hub.
// Each new site's cost estimate includes its inbound link exactly once.
export function connect(group: Prospect[], network: boolean) {
  const links: Link[] = [];
  const remaining = new Set(group.slice(1));
  const connected = group.slice(0, 1);
  while (remaining.size) {
    let next: Link | undefined;
    for (const from of connected)
      for (const to of remaining) {
        const miles = distance(from, to);
        if (!next || miles < next.miles) next = { from, to, miles };
      }
    if (!next) break;
    links.push(next);
    if (network) connected.push(next.to);
    remaining.delete(next.to);
  }
  return links;
}
export function validTerms(t: Terms) {
  return (
    [t.share, t.lineCost, t.hubCost, t.extraLength].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) &&
    t.share <= 100 &&
    t.extraLength <= 500 &&
    t.lineCost <= 1e9 &&
    t.hubCost <= 1e12
  );
}
export function screen(group: Prospect[], terms: Terms) {
  const hub = group[0];
  const links = connect(group, terms.network);
  const factor = 1 + terms.extraLength / 100;
  const miles = links.reduce((n, l) => n + l.miles, 0);
  const routed = miles * factor;
  const direct = group.slice(1).reduce((n, p) => n + distance(hub, p), 0);
  const savings = links.reduce(
    (n, { to }) =>
      n + (to.facility_cost * to.working_interest * terms.share) / 100,
    0,
  );
  const netLength = links.reduce(
    (n, l) => n + l.miles * factor * l.to.working_interest,
    0,
  );
  const line = netLength * terms.lineCost;
  const expansion = (hub?.working_interest ?? 0) * terms.hubCost;
  const delta = savings - expansion - line;
  const standalone = group.reduce(
    (n, p) => n + p.facility_cost * p.working_interest,
    0,
  );
  const changes = group.map((p, i) => {
    const link = links.find((l) => l.to === p);
    const cost =
      i === 0
        ? p.facility_cost + terms.hubCost
        : p.facility_cost * (1 - terms.share / 100) +
          (link?.miles ?? 0) * factor * terms.lineCost;
    return { p, cost };
  });
  const breakEven =
    netLength > 0 && savings >= expansion
      ? (savings - expansion) / netLength
      : null;
  return {
    links,
    miles,
    routed,
    direct,
    netLength,
    standalone,
    savings,
    line,
    expansion,
    delta,
    shared: standalone - delta,
    breakEven,
    changes,
  };
}
export function economics(
  group: Prospect[],
  s: ScenarioResult,
  point: FrontierPoint,
  delta: number,
) {
  let drillNpv = 0,
    capital = 0,
    priorNpv = 0,
    priorCapital = 0;
  for (const p of group) {
    const options = s.prospect_results.find(
      (r) => r.prospect_id === p.prospect_id,
    )?.decision_comparison.options;
    const prior = options?.[point.allocation[p.prospect_id]];
    if (!prior || !options?.drill) return null;
    drillNpv += options.drill.expected_npv;
    capital += options.drill.capital_required;
    priorNpv += prior.expected_npv;
    priorCapital += prior.capital_required;
  }
  const sharedNpv = drillNpv + delta;
  return {
    drillNpv,
    capital,
    priorNpv,
    sharedNpv,
    sharedCapital: capital - delta,
    change: sharedNpv - priorNpv,
    remaining: point.capital_remaining + priorCapital - capital + delta,
  };
}
export const planTag = "[Shared development]";
export function conflicts(input: PortfolioInput, group: Prospect[]) {
  const c = input.constraints;
  const required = new Set([
    ...(c.mandatory_drill ?? []),
    ...Object.keys(c.fixed_decisions).filter(
      (id) => c.fixed_decisions[id] === "drill",
    ),
  ]);
  for (const p of group) {
    const id = p.prospect_id;
    if (p.notes?.includes(planTag))
      return "This site already includes shared costs. Start from its original portfolio.";
    if (
      c.mandatory_defer?.includes(id) ||
      (c.fixed_decisions[id] && c.fixed_decisions[id] !== "drill")
    )
      return p.name + " has a conflicting mandate.";
    required.add(id);
  }
  if (
    c.max_prospects_drilled != null &&
    required.size > c.max_prospects_drilled
  )
    return "The proposed group exceeds the maximum drill count.";
  return "";
}
export function drillCase(
  input: PortfolioInput,
  group: Prospect[],
  terms: Terms,
): PortfolioInput {
  if (
    group.length < 2 ||
    !validTerms(terms) ||
    !validGroup(group) ||
    group.some((p) => !input.prospects.includes(p)) ||
    new Set(group.map(isOffshore)).size > 1 ||
    conflicts(input, group)
  )
    throw Error("Review this development case before copying.");
  const { changes, links } = screen(group, terms);
  const fixed = { ...input.constraints.fixed_decisions };
  const prospects = input.prospects.map((p) => {
    const row = changes.find((c) => c.p.prospect_id === p.prospect_id);
    if (!row) return p;
    const link = links.find((l) => l.to === row.p);
    fixed[p.prospect_id] = "drill";
    const notes = [
      p.notes,
      planTag +
        " Hub " +
        group[0].name +
        " | " +
        (terms.network ? "Shortest network" : "Direct links") +
        " | " +
        (link
          ? "From " + link.from.name + " (" + link.miles.toFixed(3) + " mi)"
          : "Hub site") +
        " | Gross facilities previously $" +
        p.facility_cost +
        " | " +
        terms.share +
        "% satellite savings, $" +
        terms.lineCost +
        "/mi, +" +
        terms.extraLength +
        "% routing, $" +
        terms.hubCost +
        " hub upgrade. Assumptions only.",
    ]
      .filter(Boolean)
      .join("\n");
    if (notes.length > 4000 || row.cost > 1e12)
      throw Error(
        "Review facility costs and available notes space on " + p.name + ".",
      );
    return { ...p, notes, facility_cost: row.cost };
  });
  return {
    ...input,
    name: (
      "Shared development - " +
      group[0].name +
      " + " +
      (group.length - 1)
    ).slice(0, 120),
    prospects,
    constraints: { ...input.constraints, fixed_decisions: fixed },
  };
}

export function validGroup(group: Prospect[]) {
  return (
    new Set(group.map((p) => p.prospect_id)).size === group.length &&
    group.every(
      (p) =>
        validSite(p) &&
        Number.isFinite(p.facility_cost) &&
        p.facility_cost >= 0 &&
        Number.isFinite(p.working_interest) &&
        p.working_interest >= 0 &&
        p.working_interest <= 1,
    )
  );
}

// Compare both hub orientations because ownership and avoided capital can differ.
export function opportunities(
  input: PortfolioInput,
  sites: Prospect[],
  terms: Terms,
  range: number,
) {
  const pairs: { group: Prospect[]; delta: number; miles: number }[] = [];
  if (!validTerms(terms)) return pairs;
  sites.forEach((a, i) =>
    sites.slice(i + 1).forEach((b) => {
      const group = [a, b];
      const miles = distance(a, b);
      if (
        miles > range ||
        miles < 0.001 ||
        isOffshore(a) !== isOffshore(b) ||
        a.hydrocarbon_type !== b.hydrocarbon_type ||
        !validGroup(group) ||
        conflicts(input, group)
      )
        return;
      const forward = screen(group, terms),
        back = screen([b, a], terms);
      pairs.push({
        group: forward.delta >= back.delta ? group : [b, a],
        delta: Math.max(forward.delta, back.delta),
        miles,
      });
    }),
  );
  return pairs.sort((a, b) => b.delta - a.delta || a.miles - b.miles);
}
