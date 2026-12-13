import { useEffect, useRef, useState } from "react";
import type {
  AnalysisResult,
  FrontierPoint,
  Prospect,
  ProspectResult,
  ScenarioResult,
} from "../types/api.generated";
import { money, percent } from "./api";
import { DECISION_LABELS } from "../lib/constants";

export function Decision({ value }: { value: string }) {
  return (
    <span className={`decision decision-${value}`}>
      {DECISION_LABELS[value] ?? value}
    </span>
  );
}

export function Metrics({ point }: { point: FrontierPoint }) {
  return (
    <dl className="metrics">
      <div>
        <dt>Expected NPV</dt>
        <dd>{money(point.expected_npv)}</dd>
      </div>
      <div>
        <dt>Capital deployed</dt>
        <dd>{money(point.capital_deployed)}</dd>
      </div>
      <div>
        <dt>Capital remaining</dt>
        <dd>{money(point.capital_remaining)}</dd>
      </div>
      <div>
        <dt>Probability of loss</dt>
        <dd>{percent(point.probability_of_loss)}</dd>
      </div>
    </dl>
  );
}

// Keep the full plot and its axis labels visible on narrow screens.
function usePlotWidth(max: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(max);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(300, Math.min(max, entry.contentRect.width))),
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [max]);
  return { ref, width };
}

export function Frontier({
  scenario,
  onSelect,
  selected,
}: {
  scenario: ScenarioResult;
  onSelect: (p: FrontierPoint | null) => void;
  selected: FrontierPoint | null;
}) {
  const points = scenario.optimization_result.efficient_frontier;
  const rec = scenario.optimization_result.recommended_portfolio;
  const all = [...points, rec];
  const { ref, width } = usePlotWidth(760);
  const span = width - 150;
  const maxX = Math.max(...all.map((p) => p.expected_loss), 1) * 1.1;
  const minY = Math.min(0, ...all.map((p) => p.expected_npv)),
    maxY = Math.max(...all.map((p) => p.expected_npv), 1) * 1.1;
  const x = (v: number) => 90 + (v / maxX) * span;
  const y = (v: number) => 245 - ((v - minY) / (maxY - minY)) * 200;
  return (
    <section className="panel frontier">
      <div className="section-head">
        <div>
          <h2>Return and downside</h2>
          <p>Choose an allocation to inspect the tradeoff.</p>
        </div>
        <button onClick={() => onSelect(null)}>Reset to recommendation</button>
      </div>
      <div className="table-scroll" ref={ref}>
        <svg
          viewBox={`0 0 ${width} 320`}
          role="img"
          aria-label="Efficient frontier: expected NPV versus expected loss in USD. Select allocations using the buttons below."
        >
          {Array.from({ length: 5 }, (_, i) => {
            const v = minY + ((maxY - minY) * i) / 4;
            return (
              <g key={i}>
                <line
                  x1={90}
                  x2={90 + span}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="#dce4ed"
                />
                <text x={80} y={y(v) + 4} textAnchor="end">
                  {money(v)}
                </text>
                {(width >= 480 || i % 2 === 0) && (
                  <text x={90 + (span * i) / 4} y={270} textAnchor="middle">
                    {money((maxX * i) / 4)}
                  </text>
                )}
              </g>
            );
          })}
          <polyline
            points={points
              .map((p) => `${x(p.expected_loss)},${y(p.expected_npv)}`)
              .join(" ")}
            fill="none"
            stroke="#225acb"
            strokeWidth={2}
          />
          {points.map((p, i) => (
            <circle
              key={i}
              cx={x(p.expected_loss)}
              cy={y(p.expected_npv)}
              r={5}
              fill="#225acb"
            >
              <title>{`Allocation ${i + 1}: ${money(p.expected_npv)} NPV, ${money(p.expected_loss)} expected loss`}</title>
            </circle>
          ))}
          <circle
            cx={x((selected ?? rec).expected_loss)}
            cy={y((selected ?? rec).expected_npv)}
            r={9}
            fill="white"
            stroke="#157554"
            strokeWidth={3}
          />
          <text x={90 + span / 2} y={307} textAnchor="middle">
            Expected loss ($)
          </text>
          <text x={90} y={22}>
            Expected NPV ($)
          </text>
        </svg>
      </div>
      <div className="allocation-options">
        {points.map((p, i) => {
          const recommended = Object.entries(rec.allocation).every(
            ([id, decision]) => p.allocation[id] === decision,
          );
          return (
            <button
              key={i}
              aria-pressed={selected === p || (!selected && recommended)}
              onClick={() => onSelect(recommended ? null : p)}
            >
              Allocation {i + 1}
              {recommended ? " · Recommended" : ""}
              <strong>{money(p.expected_npv)}</strong>
              <span>{money(p.expected_loss)} expected loss</span>
            </button>
          );
        })}
      </div>
      <p className="muted">
        Expected loss averages only the negative portion of NPV across all
        outcomes. The solver uses this measure to choose an allocation.
      </p>
    </section>
  );
}

export function ProspectEvidence({
  prospect,
  result,
}: {
  prospect: Prospect;
  result: ProspectResult;
}) {
  const sim = result.simulation;
  const max = Math.max(...sim.npv_histogram_data.map((b) => b.frequency), 1);
  return (
    <div className="evidence">
      <p className="muted">
        Drill economics · {prospect.resource_estimate.unit} resource basis
      </p>
      <dl className="metrics compact">
        <div>
          <dt>Expected drill NPV</dt>
          <dd>{money(sim.expected_npv)}</dd>
        </div>
        <div>
          <dt>Positive drill NPV</dt>
          <dd>{percent(sim.probability_positive_npv)}</dd>
        </div>
      </dl>
      <h3>Compare alternatives</h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Decision</th>
              <th>Capital</th>
              <th>Expected NPV</th>
              <th>P(positive)</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(result.decision_comparison.options).map((o) => (
              <tr key={o.decision_type}>
                <td>
                  <Decision value={o.decision_type} />
                </td>
                <td>{money(o.capital_required)}</td>
                <td>{money(o.expected_npv)}</td>
                <td>{percent(o.probability_positive_npv)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Drill NPV distribution</h3>
      <svg
        viewBox="0 0 440 170"
        role="img"
        aria-label={`NPV distribution: high P10 ${money(sim.npv_distribution.p10)}, median ${money(sim.npv_distribution.p50)}, low P90 ${money(sim.npv_distribution.p90)}`}
      >
        {sim.npv_histogram_data.map((b, i) => (
          <rect
            key={i}
            x={(i * 400) / sim.npv_histogram_data.length + 20}
            y={130 - (b.frequency / max) * 110}
            width={400 / sim.npv_histogram_data.length - 1}
            height={(b.frequency / max) * 110}
            fill={b.bin_end <= 0 ? "#b44c38" : "#225acb"}
          />
        ))}
        <text x={20} y={155}>
          {money(sim.npv_distribution.min)}
        </text>
        <text x={420} y={155} textAnchor="end">
          {money(sim.npv_distribution.max)}
        </text>
      </svg>
      <dl className="facts">
        <div>
          <dt>Low outcome (P90)</dt>
          <dd>{money(sim.npv_distribution.p90)}</dd>
        </div>
        <div>
          <dt>Median (P50)</dt>
          <dd>{money(sim.npv_distribution.p50)}</dd>
        </div>
        <div>
          <dt>High outcome (P10)</dt>
          <dd>{money(sim.npv_distribution.p10)}</dd>
        </div>
      </dl>
      <h3>Sensitivity to assumptions</h3>
      <p className="muted">
        Drill NPV with one input at 80% or 120% of its current value. Other
        draws are held constant.
      </p>
      <table>
        <thead>
          <tr>
            <th>Assumption</th>
            <th>80% input</th>
            <th>120% input</th>
          </tr>
        </thead>
        <tbody>
          {result.tornado.sensitivities.map((s) => (
            <tr key={s.variable_name}>
              <td>{s.variable_name}</td>
              <td>{money(s.low_case_npv)}</td>
              <td>{money(s.high_case_npv)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Source and assumptions</h3>
      <p>{prospect.assumption_source}</p>
      {prospect.notes && <p>{prospect.notes}</p>}
    </div>
  );
}

export function ScenarioComparison({
  analysis,
  onSelect,
}: {
  analysis: AnalysisResult;
  onSelect: (s: string) => void;
}) {
  return (
    <section className="panel">
      <h2>Scenario comparison</h2>
      <p className="muted">
        Recommendations are reoptimized under each price deck with the same
        budget and constraints.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Scenario</th>
              <th>Expected NPV</th>
              <th>Capital</th>
              <th>Expected loss</th>
              <th>P(loss)</th>
            </tr>
          </thead>
          <tbody>
            {analysis.scenario_comparison.scenario_results.map((s) => {
              const p = s.optimization_result.recommended_portfolio;
              return (
                <tr key={s.scenario_name}>
                  <td>
                    <button
                      className="text-button"
                      onClick={() => onSelect(s.scenario_name)}
                    >
                      {s.scenario_name}
                    </button>
                  </td>
                  <td>{money(p.expected_npv)}</td>
                  <td>{money(p.capital_deployed)}</td>
                  <td>{money(p.expected_loss)}</td>
                  <td>{percent(p.probability_of_loss)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3>Decisions that change</h3>
      <p>
        {analysis.scenario_comparison.fragile_prospects.length} of{" "}
        {analysis.input.prospects.length} prospects change their constrained
        allocation across scenarios.
      </p>
      {analysis.scenario_comparison.fragile_prospects.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Prospect</th>
                {analysis.scenario_comparison.scenario_results.map((s) => (
                  <th key={s.scenario_name}>{s.scenario_name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {analysis.input.prospects
                .filter((p) =>
                  analysis.scenario_comparison.fragile_prospects.includes(
                    p.prospect_id,
                  ),
                )
                .map((p) => (
                  <tr key={p.prospect_id}>
                    <td>{p.name}</td>
                    {analysis.scenario_comparison.scenario_results.map((s) => (
                      <td key={s.scenario_name}>
                        <Decision
                          value={
                            s.optimization_result.recommended_portfolio
                              .allocation[p.prospect_id]
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}{" "}
    </section>
  );
}
