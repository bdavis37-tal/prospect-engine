import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type {
  AnalysisResult,
  FrontierPoint,
  JobRecord,
  PortfolioInput,
  PortfolioRecord,
  Prospect,
} from "../types/api.generated";
import {
  api,
  ApiError,
  download,
  friendly,
  loadSample,
  money,
  percent,
} from "./api";
import { newPortfolio, newProspect } from "./defaults";
import { editableInput, type Draft } from "./drafts";
import { namedPortfolioInput } from "./portfolioNames";
import { ErrorBoundary } from "react-error-boundary";
import { Drawer } from "./shared";
import {
  PortfolioSettings,
  ProspectEditor,
  RequiredDecision,
  requiredDecision,
} from "./Editors";
import {
  Decision,
  Frontier,
  Metrics,
  ProspectEvidence,
  ScenarioComparison,
} from "./Results";
import { csvTemplate, exportAllocation, importProspects } from "./importExport";
import { DECISION_LABELS } from "../lib/constants";
import { AllocationComparison } from "./AllocationComparison";
import { PriceEditor } from "./PriceEditor";
import "./workbench.css";

import type { Plan } from "./Development";
const Development = lazy(() => import("./Development"));
const Subsurface = lazy(() => import("./Subsurface"));
type View =
  | "overview"
  | "prospects"
  | "allocation"
  | "scenarios"
  | "reports"
  | "locations";
const views: View[] = [
  "locations",
  "overview",
  "prospects",
  "allocation",
  "scenarios",
  "reports",
];
const active = (job: JobRecord | null) =>
  !!job && ["queued", "running", "cancelling"].includes(job.status);
const fingerprint = (input: PortfolioInput) => JSON.stringify(input);

export default function Workbench() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const draftId = useRef<string>(crypto.randomUUID());
  const workspaceEpoch = useRef(0);
  const pendingRun = useRef<{ fingerprint: string; key: string } | null>(null);
  const [conflict, setConflict] = useState<Draft | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [input, setInput] = useState<PortfolioInput | null>(null),
    [saved, setSaved] = useState<PortfolioRecord | null>(null),
    [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [sample, setSample] = useState<"permian" | "gom" | null>(null),
    [view, setView] = useState<View>("allocation"),
    [scenarioName, setScenarioName] = useState(""),
    [selectedPoint, setSelectedPoint] = useState<FrontierPoint | null>(null);
  const [portfolios, setPortfolios] = useState<PortfolioRecord[]>([]),
    [jobs, setJobs] = useState<JobRecord[]>([]),
    [job, setJob] = useState<JobRecord | null>(null),
    [runId, setRunId] = useState<string | null>(null);
  const [user, setUser] = useState<{
      name: string;
      mode: string;
      workspace_id: string;
    } | null>(null),
    [authReady, setAuthReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [fields, setFields] = useState<{ field: string; message: string }[]>([]),
    [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null),
    [editing, setEditing] = useState(false),
    [settings, setSettings] = useState(false),
    [spatial3d, setSpatial3d] = useState(false);
  const [query, setQuery] = useState(""),
    [decisionFilter, setDecisionFilter] = useState("all"),
    [sort, setSort] = useState<"name" | "npv" | "capital">("npv"),
    [descending, setDescending] = useState(true),
    [baseline, setBaseline] = useState<AnalysisResult | null>(null);
  const [baselineId, setBaselineId] = useState(""),
    [importErrors, setImportErrors] = useState<string[]>([]);
  const reportError = (e: unknown) => {
    setError(e instanceof Error ? e.message : "An unexpected error occurred");
    setFields(e instanceof ApiError ? e.fields : []);
    if (e instanceof ApiError && e.fields.length) {
      const match = e.fields[0].field.match(/prospects\.(\d+)/);
      if (match && input?.prospects[Number(match[1])]) {
        setSelectedId(input.prospects[Number(match[1])].prospect_id);
        setEditing(true);
      } else if (e.fields[0].field.includes("price_scenarios"))
        setView("scenarios");
      else setSettings(true);
    }
  };
  const navigate = (v: View) => {
    setView(v);
    setQuery("");
    window.scrollTo(0, 0);
    const params = new URLSearchParams();
    params.set("view", v);
    if (runId) params.set("run", runId);
    history.pushState(null, "", `#${params}`);
  };
  const openResult = (result: AnalysisResult, id: string | null) => {
    setAnalysis(result);
    setScenarioName(
      result.scenario_comparison.scenario_results[0]?.scenario_name ?? "",
    );
    setSelectedPoint(null);
    setRunId(id);
    setBaseline(null);
    setBaselineId("");
    setView("allocation");
    const params = new URLSearchParams({ view: "allocation" });
    if (id) params.set("run", id);
    history.replaceState(null, "", "#" + params);
    setDecisionFilter("all");
    setQuery("");
    window.scrollTo(0, 0);
  };
  function switchPortfolio(
    next: PortfolioInput | null,
    record: PortfolioRecord | null = null,
    id = record?.id ?? crypto.randomUUID(),
  ) {
    workspaceEpoch.current++;
    draftId.current = id;
    setPlan(null);
    pendingRun.current = null;
    setInput(next);
    window.scrollTo(0, 0);
    setSaved(record);
    setAnalysis(null);
    setSample(null);
    setSpatial3d(false);
    setJob(null);
    setJobs([]);
    setRunId(null);
    setScenarioName("");
    setSelectedPoint(null);
    setBaseline(null);
    setBaselineId("");
    setConflict(null);
    setSelectedId(null);
    setSettings(false);
    setEditing(false);
    setQuery("");
    setDecisionFilter("all");
    setSort("npv");
    setDescending(true);
    setFields([]);
    setError("");
    setNotice("");
    setImportErrors([]);
    setBusy(false);
    setView("prospects");
    if (!next && user) {
      // Returning home closes only the active pointer. Recovery copies remain available.
      localStorage.removeItem(`prospect-draft:${user.workspace_id}`);
    }
    history.replaceState(
      null,
      "",
      next ? "#view=prospects" : location.pathname,
    );
    return workspaceEpoch.current;
  }

  function draftConflict(d: Draft, record: PortfolioRecord) {
    return (
      d.baseRevision !== record.revision &&
      fingerprint(editableInput(d.input)) !== fingerprint(record.input)
    );
  }

  async function restoreDraft(d: Draft, record: PortfolioRecord | null) {
    const input = editableInput(d.input);
    if (record && draftConflict(d, record)) {
      switchPortfolio(record.input, record);
      setConflict(d);
      return;
    }
    const epoch = switchPortfolio(input, record, d.id);
    if (d.jobId && record) {
      const j = await api.job(d.jobId);
      if (workspaceEpoch.current !== epoch || j.portfolio_id !== record.id)
        return;
      setJob(j);
      if (j.status === "failed") setError(j.message);
      if (j.status === "completed") {
        const result = await api.result(j.id);
        if (workspaceEpoch.current === epoch) openResult(result, j.id);
      }
    } else if (d.sample) {
      const result = await loadSample(d.sample);
      if (workspaceEpoch.current === epoch) {
        setSample(d.sample);
        openResult(result, null);
      }
    }
  }
  useEffect(() => {
    api
      .me()
      .then(async (identity) => {
        setUser(identity);
        const list = await api.portfolios();
        setPortfolios(list);
        if (workspaceEpoch.current > 0) return;
        const nameDraft = (d: Draft): Draft => ({
          ...d,
          input: namedPortfolioInput(
            d.input,
            list.find((p) => p.id === d.savedId)?.name,
          ),
        });
        const recoveredDrafts: Draft[] = JSON.parse(
          localStorage.getItem(`prospect-drafts:${identity.workspace_id}`) ??
            "[]",
        );
        const namedDrafts = recoveredDrafts.map(nameDraft);
        setDrafts(namedDrafts);
        localStorage.setItem(
          `prospect-drafts:${identity.workspace_id}`,
          JSON.stringify(namedDrafts),
        );
        const raw = localStorage.getItem(
          `prospect-draft:${identity.workspace_id}`,
        );
        if (raw) {
          try {
            const d = nameDraft(JSON.parse(raw));
            if (d.input?.prospects && d.input?.constraints) {
              await restoreDraft(
                d,
                list.find((p) => p.id === d.savedId) ?? null,
              );
            }
          } catch {
            setNotice(
              "The saved browser draft could not be recovered. Open a saved portfolio.",
            );
          }
        }
        const run = new URLSearchParams(location.hash.slice(1)).get("run");
        if (run && !raw) {
          const r = await api.result(run);
          const j = await api.job(run);
          if (workspaceEpoch.current !== 0) return;
          const record = list.find((p) => p.id === j.portfolio_id);
          if (record) {
            switchPortfolio(record.input, record);
            openResult(r, run);
            setJob(j);
          }
        }
      })
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401))
          setNotice(
            "Saved work is unavailable. You can still explore sample portfolios.",
          );
      })
      .finally(() => setAuthReady(true));
  }, []);
  useEffect(() => {
    const pop = () => {
      const v = new URLSearchParams(location.hash.slice(1)).get("view");
      if (views.includes(v as View)) setView(v as View);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    if (
      !conflict &&
      authReady &&
      user &&
      input &&
      (!sample ||
        saved ||
        fingerprint(input) !== fingerprint(analysis?.input ?? input))
    ) {
      try {
        const current: Draft = {
          id: draftId.current,
          input,
          savedId: saved?.id,
          baseRevision: saved?.revision,
          jobId: saved && job?.portfolio_id === saved.id ? job.id : undefined,
          sample,
        };
        localStorage.setItem(
          `prospect-draft:${user.workspace_id}`,
          JSON.stringify(current),
        );
        const previous: Draft[] = JSON.parse(
          localStorage.getItem(`prospect-drafts:${user.workspace_id}`) ?? "[]",
        );
        const next = [
          current,
          ...previous.filter(
            (d) => d.id !== current.id && (!saved || d.savedId !== saved.id),
          ),
        ].slice(0, 20);
        localStorage.setItem(
          `prospect-drafts:${user.workspace_id}`,
          JSON.stringify(next),
        );
        setDrafts(next);
      } catch {
        setNotice(
          "Browser draft storage is full. Save your portfolio to preserve changes.",
        );
      }
    }
  }, [authReady, user, input, saved, job, sample, analysis, conflict]);
  useEffect(() => {
    if (!saved || !user) return;
    let current = true;
    api
      .jobs(saved.id)
      .then((list) => {
        if (current) setJobs(list);
      })
      .catch((e) => {
        if (current) reportError(e);
      });
    return () => {
      current = false;
    };
  }, [saved, user, job?.status]);
  useEffect(() => {
    if (!active(job) || job?.portfolio_id !== saved?.id) return;
    const epoch = workspaceEpoch.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const j = await api.job(job!.id);
        if (
          stopped ||
          epoch !== workspaceEpoch.current ||
          j.portfolio_id !== saved?.id
        )
          return;
        if (j.status === "completed") {
          const result = await api.result(j.id);
          if (stopped || epoch !== workspaceEpoch.current) return;
          setSample(null);
          openResult(result, j.id);
          setNotice("Analysis complete. Results are saved.");
          setError("");
        } else if (j.status === "failed") {
          setError(j.message);
        } else if (active(j)) {
          timer = setTimeout(poll, 1200);
        }
        setJob(j);
      } catch (e) {
        if (!stopped) {
          if (workspaceEpoch.current === epoch) reportError(e);
          timer = setTimeout(poll, 4000);
        }
      }
    };
    timer = setTimeout(poll, 500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job?.id, job?.status, saved?.id]);
  const scenario =
    analysis?.scenario_comparison.scenario_results.find(
      (s) => s.scenario_name === scenarioName,
    ) ?? analysis?.scenario_comparison.scenario_results[0];
  const point =
    selectedPoint ??
    scenario?.optimization_result.recommended_portfolio ??
    null;
  const comparison = selectedPoint && analysis && scenario && (
    <AllocationComparison
      recommended={scenario.optimization_result.recommended_portfolio}
      selected={selectedPoint}
      prospects={analysis.input.prospects}
    />
  );
  const stale =
    !!analysis && !!input && fingerprint(analysis.input) !== fingerprint(input);
  const dirty =
    !!input &&
    (saved
      ? fingerprint(input) !== fingerprint(saved.input)
      : !sample || stale);
  const selectedDraft = input?.prospects.find(
    (p) => p.prospect_id === selectedId,
  );
  const resultProspect = analysis?.input.prospects.find(
    (p) => p.prospect_id === selectedId,
  );
  const selected = editing ? selectedDraft : (resultProspect ?? selectedDraft);
  const tableInput = view === "prospects" ? input : (analysis?.input ?? input);
  const selectedEvidence = scenario?.prospect_results.find(
    (p) => p.prospect_id === selectedId,
  );
  const baselineScenario = baseline?.scenario_comparison.scenario_results.find(
    (s) => s.scenario_name === scenario?.scenario_name,
  );
  const rows = useMemo(() => {
    if (!tableInput) return [];
    return tableInput.prospects
      .map((p) => {
        const d =
          view === "allocation" ? point?.allocation[p.prospect_id] : undefined;
        const r =
          d &&
          scenario?.prospect_results.find(
            (r) => r.prospect_id === p.prospect_id,
          );
        const option = d ? r?.decision_comparison.options[d] : undefined;
        return { p, d, option };
      })
      .filter(
        (r) =>
          `${r.p.name} ${r.p.basin} ${friendly(r.p.basin)}`
            .toLowerCase()
            .includes(query.toLowerCase()) &&
          (view === "prospects" ||
            decisionFilter === "all" ||
            r.d === decisionFilter),
      )
      .sort((a, b) => {
        if (view === "prospects") return a.p.name.localeCompare(b.p.name);
        const v =
          sort === "name"
            ? a.p.name.localeCompare(b.p.name)
            : sort === "npv"
              ? (a.option?.expected_npv ?? 0) - (b.option?.expected_npv ?? 0)
              : (a.option?.capital_required ?? 0) -
                (b.option?.capital_required ?? 0);
        return descending ? -v : v;
      });
  }, [
    tableInput,
    point,
    scenario,
    query,
    decisionFilter,
    sort,
    descending,
    view,
  ]);
  const mutate = (value: PortfolioInput) => {
    setInput(value);
    pendingRun.current = null;
    setFields([]);
  };
  const editProspect = (p: Prospect) => {
    if (input)
      mutate({
        ...input,
        prospects: input.prospects.map((old) =>
          old.prospect_id === p.prospect_id ? p : old,
        ),
      });
  };
  const save = async () => {
    if (!input) throw Error("No portfolio selected");
    if (conflict) throw Error("Choose which version to work on before saving.");
    if (saved && !dirty) return saved;
    const epoch = workspaceEpoch.current;
    let p: PortfolioRecord;
    try {
      p = await api.save(input, saved);
    } catch (error) {
      if (
        saved &&
        error instanceof ApiError &&
        error.status === 409 &&
        workspaceEpoch.current === epoch
      ) {
        const records = await api.portfolios();
        const latest = records.find((item) => item.id === saved.id);
        if (latest && workspaceEpoch.current === epoch) {
          setPortfolios(records);
          await restoreDraft(
            {
              id: draftId.current,
              savedId: saved.id,
              baseRevision: saved.revision,
              input,
            },
            latest,
          );
        }
      }
      throw error;
    }
    if (workspaceEpoch.current !== epoch) throw Error("Portfolio switched.");
    setSaved(p);
    setInput((current) => (current === input ? p.input : current));
    setPortfolios((items) => [p, ...items.filter((item) => item.id !== p.id)]);
    setNotice("Portfolio saved.");
    return p;
  };
  const run = async () => {
    if (!input) return;
    const epoch = workspaceEpoch.current;
    setBusy(true);
    setError("");
    setFields([]);
    try {
      const p = await save();
      const snapshot = fingerprint(p.input);
      if (pendingRun.current?.fingerprint !== snapshot)
        pendingRun.current = {
          fingerprint: snapshot,
          key: crypto.randomUUID(),
        };
      const j = await api.run(p.id, p.input, pendingRun.current.key);
      if (workspaceEpoch.current !== epoch) return;
      pendingRun.current = null;
      setJob(j);
      setNotice("");
    } catch (e) {
      if (workspaceEpoch.current === epoch) reportError(e);
    } finally {
      if (workspaceEpoch.current === epoch) setBusy(false);
    }
  };
  const loadDemo = async (id: "permian" | "gom", map = false) => {
    const epoch = ++workspaceEpoch.current;
    setBusy(true);
    try {
      const r = await loadSample(id);
      if (workspaceEpoch.current !== epoch) return;
      switchPortfolio(structuredClone(r.input));
      openResult(r, null);
      setSample(id);
      if (map) {
        setView("locations");
        history.replaceState(null, "", "#view=locations");
      }
    } catch (e) {
      if (workspaceEpoch.current === epoch) reportError(e);
    } finally {
      if (workspaceEpoch.current === epoch) setBusy(false);
    }
  };
  const openSaved = async (p: PortfolioRecord) => {
    const draft = drafts.find((d) => d.savedId === p.id);
    if (draft && draftConflict(draft, p)) {
      await restoreDraft(draft, p);
      return;
    }
    const epoch = switchPortfolio(
      draft ? editableInput(draft.input) : p.input,
      p,
    );
    try {
      const list = await api.jobs(p.id);
      if (workspaceEpoch.current !== epoch) return;
      setJobs(list);
      const j = list.find((j) => j.status === "completed");
      if (j) {
        const result = await api.result(j.id);
        if (workspaceEpoch.current !== epoch) return;
        openResult(result, j.id);
        setJob(j);
      }
      const pending = list.find(active);
      if (pending) setJob(pending);
    } catch (e) {
      reportError(e);
    }
  };
  const perform = async (action: () => Promise<unknown>) => {
    const epoch = workspaceEpoch.current;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (workspaceEpoch.current === epoch) reportError(e);
    } finally {
      if (workspaceEpoch.current === epoch) setBusy(false);
    }
  };
  async function importFile(file: File) {
    const epoch = workspaceEpoch.current;
    setImportErrors([]);
    if (file.size > 2_000_000) {
      setImportErrors(["File exceeds 2 MB."]);
      return;
    }
    try {
      const text = await file.text();
      if (workspaceEpoch.current !== epoch) return;
      if (file.name.toLowerCase().endsWith(".csv")) {
        const r = importProspects(text);
        setImportErrors(r.errors);
        if (!r.errors.length) {
          mutate({
            ...input!,
            prospects: r.prospects,
            constraints: newPortfolio().constraints,
            decisions: null,
          });
          setNotice(
            "Imported prospects. Review all defaults and assumptions before running.",
          );
        }
      } else {
        const parsed = JSON.parse(text);
        const candidate = parsed.input ?? parsed;
        if (
          !Array.isArray(candidate.prospects) ||
          !Array.isArray(candidate.price_scenarios)
        )
          throw Error("Use an exported portfolio JSON file.");
        const validated = await api.save(candidate, null);
        setPortfolios((items) => [validated, ...items]);
        if (workspaceEpoch.current !== epoch) return;
        switchPortfolio(validated.input, validated);
        setNotice("Imported and saved portfolio.");
      }
    } catch (e) {
      reportError(e);
    }
  }
  const startNew = () => switchPortfolio(newPortfolio());
  const recoverDraft = (d: Draft) =>
    restoreDraft(d, portfolios.find((p) => p.id === d.savedId) ?? null);
  async function showHistoricalRun(j: JobRecord) {
    if (j.portfolio_id !== saved?.id) return;
    const epoch = workspaceEpoch.current;
    const result = await api.result(j.id);
    if (workspaceEpoch.current === epoch) {
      openResult(result, j.id);
      if (!active(job)) setJob(j);
    }
  }
  const exportCsv = () => {
    if (!input || !point || !scenario || !analysis) return;
    const options = Object.fromEntries(
      scenario.prospect_results.map((r) => {
        const o =
          r.decision_comparison.options[point.allocation[r.prospect_id]];
        return [
          r.prospect_id,
          { capital: o.capital_required, npv: o.expected_npv },
        ];
      }),
    );
    exportAllocation(analysis.input, point.allocation, options, {
      scenario: scenario.scenario_name,
      model_version: analysis.model_version,
      input_hash: analysis.input_hash,
      generated_at: analysis.generated_at,
      discount_rate: String(analysis.input.discount_rate),
      random_seed: String(analysis.input.random_seed),
      percentile_convention: "exceedance",
      allocation: selectedPoint
        ? "selected frontier alternative"
        : "recommended",
    });
  };
  return (
    <div className={input ? "workbench" : "workbench library"}>
      <a className="skip-link" href="#workspace">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <a
          className="brand"
          aria-label="Prospect Engine"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            switchPortfolio(null);
          }}
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3 7 14 2l11 5-11 5L3 7Zm0 7 11 5 11-5M3 21l11 5 11-5"
              stroke="currentColor"
              strokeWidth="2"
            />
          </svg>
          <span>
            Prospect<span className="brand-sub">Engine</span>
          </span>
        </a>
        {input && (
          <>
            {" "}
            <div className="sidebar-divider" />
            <nav aria-label="Workspace navigation">
              {views.map((v) => (
                <button
                  key={v}
                  className={view === v ? "active" : ""}
                  aria-current={view === v ? "page" : undefined}
                  onClick={() => navigate(v)}
                >
                  {v === "locations" ? "Field map" : friendly(v)}
                </button>
              ))}
            </nav>
          </>
        )}
      </aside>
      <div className="app-body">
        <header className="topbar">
          <div className="breadcrumb">
            {input && (
              <>
                <button
                  className="text-button"
                  onClick={() => switchPortfolio(null)}
                >
                  Portfolios
                </button>
                <span>/</span>
                {view === "locations" ? "Field map" : friendly(view)}
              </>
            )}
          </div>
          <div className="topbar-right">
            <span className="connection">
              {user ? user.name : authReady ? "Sample access" : "Connecting…"}
            </span>
            {user && user.mode !== "local" && (
              <button
                onClick={() =>
                  perform(async () => {
                    await api.logout();
                    localStorage.removeItem(
                      `prospect-draft:${user.workspace_id}`,
                    );
                    location.assign("/");
                  })
                }
              >
                Sign out
              </button>
            )}
            {!user && authReady && (
              <a className="button" href="/api/auth/login">
                Sign in
              </a>
            )}
            <button
              className={input ? undefined : "primary"}
              onClick={startNew}
            >
              New portfolio
            </button>
          </div>
        </header>
        <main id="workspace" tabIndex={-1}>
          {(error || fields.length > 0) && (
            <div className="error-banner" role="alert">
              <strong>{error}</strong>
              {fields.length > 0 && (
                <ul>
                  {fields.map((f) => (
                    <li key={f.field}>
                      {f.field}: {f.message}
                    </li>
                  ))}
                </ul>
              )}
              <button
                onClick={() => {
                  setError("");
                  setFields([]);
                }}
              >
                Dismiss
              </button>
            </div>
          )}
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                ×
              </button>
            </div>
          )}
          {conflict && saved && (
            <div className="notice" role="status">
              Showing saved revision {saved.revision}. The browser draft has a
              different or unknown base revision.
              <button onClick={() => switchPortfolio(saved.input, saved)}>
                Use saved version
              </button>
              <button
                onClick={() =>
                  switchPortfolio(
                    {
                      ...editableInput(conflict.input),
                      name:
                        conflict.input.name.slice(0, 103) + " (recovered copy)",
                    },
                    null,
                    conflict.id,
                  )
                }
              >
                Recover draft as a copy
              </button>
            </div>
          )}
          {!input ? (
            <div className="home">
              <div className="page-heading">
                <h1>Portfolios</h1>
                <p>
                  Compare drilling, farm-out, sale and deferral across your
                  prospects.
                </p>
              </div>
              {(portfolios.length > 0 || drafts.length > 0) && (
                <section className="panel">
                  <h2>Saved portfolios</h2>
                  {drafts.length > 0 && (
                    <details>
                      <summary>
                        Recover browser drafts ({drafts.length})
                      </summary>
                      <ul>
                        {drafts.map((d) => (
                          <li key={d.id}>
                            <button
                              className="text-button"
                              onClick={() => perform(() => recoverDraft(d))}
                            >
                              {d.input.name} - {d.input.prospects.length}{" "}
                              prospects
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {portfolios.length ? (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Portfolio</th>
                            <th>Prospects</th>
                            <th>Updated</th>
                            <th>Revision</th>
                          </tr>
                        </thead>
                        <tbody>
                          {portfolios.map((p) => (
                            <tr key={p.id}>
                              <td>
                                <button
                                  className="text-button"
                                  onClick={() => openSaved(p)}
                                >
                                  {p.name}
                                </button>
                              </td>
                              <td>{p.input.prospects.length}</td>
                              <td>
                                {new Date(
                                  p.updated * 1000,
                                ).toLocaleDateString()}
                              </td>
                              <td>{p.revision}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="muted">
                      {user
                        ? "Your saved analyses will appear here. Start with a new portfolio or adapt a sample."
                        : "Sign in to save, run and return to your own analyses."}
                    </p>
                  )}
                </section>
              )}
              <section>
                <div className="section-head">
                  <h2>Sample portfolios</h2>
                  <span className="muted">
                    Illustrative data · precomputed results
                  </span>
                </div>
                <div className="sample-grid">
                  {(
                    [
                      [
                        "permian",
                        "Delaware / Midland",
                        "Permian Basin",
                        "15 prospects · $150M budget",
                      ],
                      [
                        "gom",
                        "Deepwater exploration",
                        "Gulf of Mexico",
                        "8 prospects · $600M budget",
                      ],
                    ] as const
                  ).map(([id, region, name, stats]) => (
                    <div className="sample-launch" key={id}>
                      <button
                        className="sample-card"
                        disabled={busy}
                        onClick={() => loadDemo(id)}
                      >
                        <span>{region}</span>
                        <strong>{name}</strong>
                        <span>{stats}</span>
                        <span className="open-sample">
                          Open allocation <span aria-hidden="true">→</span>
                        </span>
                      </button>
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => loadDemo(id, true)}
                        aria-label={"Explore " + name + " field map"}
                      >
                        Explore map
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <>
              <div className="portfolio-heading">
                <div>
                  <label className="portfolio-name">
                    <span className="sr-only">Portfolio name</span>
                    <input
                      value={input.name}
                      title={input.name}
                      maxLength={120}
                      onChange={(e) =>
                        mutate({ ...input, name: e.target.value })
                      }
                    />
                  </label>
                  <p>
                    {input.prospects.length}{" "}
                    {input.prospects.length === 1 ? "prospect" : "prospects"} ·{" "}
                    {money(input.capital_budget)} budget
                    {sample && " · Illustrative sample (precomputed)"}
                    {dirty
                      ? " · Unsaved changes"
                      : saved && ` · Saved revision ${saved.revision}`}
                  </p>
                </div>
                <div className="actions">
                  <button onClick={() => setSettings(true)}>
                    Assumptions & constraints
                  </button>
                  <button
                    disabled={busy || !!conflict || !user}
                    onClick={() => perform(save)}
                  >
                    Save
                  </button>
                  <button
                    className="primary"
                    disabled={busy || !!conflict || active(job) || !user}
                    onClick={run}
                  >
                    {active(job) ? "Analysis running…" : "Run analysis"}
                  </button>
                </div>
              </div>
              {active(job) && (
                <div className="job-banner" role="status">
                  <div>
                    <strong>{job!.message || "Queued for analysis"}</strong>
                    <progress
                      value={job!.progress}
                      max={1}
                      aria-label="Analysis progress"
                    />
                  </div>
                  <button
                    disabled={job?.status === "cancelling"}
                    onClick={() =>
                      perform(async () => setJob(await api.cancel(job!.id)))
                    }
                  >
                    Cancel run
                  </button>
                </div>
              )}
              {stale && (
                <div className="stale-banner" role="status">
                  {view === "locations"
                    ? "Inputs have changed. The map uses current draft locations and costs. Run analysis to update portfolio comparisons."
                    : "Inputs have changed. Displayed results belong to the previous run. Run analysis to apply your changes."}
                </div>
              )}
              {scenario &&
                view !== "prospects" &&
                view !== "scenarios" &&
                !(view === "locations" && stale) && (
                  <div className="scenario-bar">
                    <label>
                      Result scenario{" "}
                      <select
                        value={scenario.scenario_name}
                        onChange={(e) => {
                          setScenarioName(e.target.value);
                          setSelectedPoint(null);
                        }}
                      >
                        {analysis!.scenario_comparison.scenario_results.map(
                          (s) => (
                            <option key={s.scenario_name}>
                              {s.scenario_name}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <span>
                      Model {analysis!.model_version}
                      {runId && ` · Run ${runId.slice(0, 8)}`} <span>·</span>{" "}
                      {analysis!.input.simulation_iterations.toLocaleString()}{" "}
                      simulations <span>·</span>{" "}
                      {percent(analysis!.input.discount_rate)} discount rate
                    </span>
                  </div>
                )}
              {(view === "allocation" || view === "overview") && (
                <>
                  {point ? (
                    <>
                      <section className="recommendation">
                        <div>
                          <h1>
                            {selectedPoint
                              ? "Selected allocation"
                              : "Recommended allocation"}
                          </h1>
                          <p>
                            {
                              Object.values(point.allocation).filter(
                                (d) => d === "drill",
                              ).length
                            }{" "}
                            drill ·{" "}
                            {
                              Object.values(point.allocation).filter(
                                (d) => d === "farm_out",
                              ).length
                            }{" "}
                            farm-out ·{" "}
                            {
                              Object.values(point.allocation).filter(
                                (d) => d === "divest",
                              ).length
                            }{" "}
                            divest ·{" "}
                            {
                              Object.values(point.allocation).filter(
                                (d) => d === "defer",
                              ).length
                            }{" "}
                            defer
                          </p>
                        </div>
                        <span className="verified-label">
                          Constraints verified
                        </span>
                      </section>
                      <Metrics point={point} />
                      {view === "overview" && comparison}
                      {view === "overview" && (
                        <section className="panel">
                          <h2>What drives this allocation</h2>
                          {selectedPoint ? (
                            <p>
                              Showing the selected frontier alternative for{" "}
                              {scenario?.scenario_name}.
                            </p>
                          ) : (
                            <p>
                              Selected to maximize expected NPV minus{" "}
                              {analysis!.input.risk_aversion} × expected loss
                              under the supplied capital constraints.
                            </p>
                          )}
                          <dl className="facts">
                            <div>
                              <dt>Expected loss</dt>
                              <dd>{money(point.expected_loss)}</dd>
                            </div>
                            <div>
                              <dt>Average loss in worst 10% of outcomes</dt>
                              <dd>{money(point.cvar90_loss)}</dd>
                            </div>
                            <div>
                              <dt>NPV standard deviation</dt>
                              <dd>{money(point.portfolio_risk)}</dd>
                            </div>
                          </dl>
                          {analysis!.input.constraints.max_prospects_drilled !=
                            null && (
                            <p>
                              Drill count:{" "}
                              {
                                Object.values(point.allocation).filter(
                                  (d) => d === "drill",
                                ).length
                              }{" "}
                              of{" "}
                              {
                                analysis!.input.constraints
                                  .max_prospects_drilled
                              }{" "}
                              maximum.
                            </p>
                          )}
                          <h3>Binding constraints</h3>
                          {point.binding_constraints.length ? (
                            <ul>
                              {point.binding_constraints.map((c) => (
                                <li key={c}>{c}</li>
                              ))}
                            </ul>
                          ) : (
                            <p>
                              No capital or mandate constraint is binding at
                              this allocation.
                            </p>
                          )}
                          <p className="muted">
                            Results depend on the assumptions. Review sources
                            and alternative terms in each prospect before making
                            a decision.
                          </p>
                        </section>
                      )}
                    </>
                  ) : (
                    <section className="empty-state">
                      <h1>Build your first allocation</h1>
                      <p>
                        Add prospects, review economic assumptions and set price
                        scenarios. Then run the analysis.
                      </p>
                      <button onClick={() => navigate("prospects")}>
                        Review prospects
                      </button>
                    </section>
                  )}
                </>
              )}
              {((view === "allocation" && point) || view === "prospects") && (
                <section className="panel">
                  <div className="section-head">
                    <div>
                      <h2>
                        {view === "prospects"
                          ? "Prospect inputs"
                          : "Capital allocation"}
                      </h2>
                      <p>
                        {view === "prospects"
                          ? "Review assumptions and sources before running."
                          : "Select a prospect to inspect alternatives and uncertainty."}
                      </p>
                    </div>
                    {view === "prospects" && (
                      <div className="actions">
                        <button onClick={csvTemplate}>CSV template</button>
                        <label className="button file-button">
                          Import CSV / JSON
                          <input
                            type="file"
                            accept=".csv,.json"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) importFile(f);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        <button
                          disabled={input.prospects.length >= 40}
                          onClick={() => {
                            const p = newProspect();
                            mutate({
                              ...input,
                              prospects: [...input.prospects, p],
                            });
                            setSelectedId(p.prospect_id);
                            setEditing(true);
                          }}
                        >
                          Add prospect
                        </button>
                      </div>
                    )}
                  </div>
                  {importErrors.length > 0 && (
                    <ul role="alert" className="import-errors">
                      {importErrors.map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                    </ul>
                  )}
                  <div className="table-toolbar">
                    <label className="search-field">
                      <span className="sr-only">Search prospects</span>
                      <input
                        placeholder="Search prospects or basins"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    {view === "allocation" && (
                      <label>
                        Decision{" "}
                        <select
                          value={decisionFilter}
                          onChange={(e) => setDecisionFilter(e.target.value)}
                        >
                          <option value="all">All decisions</option>
                          {Object.entries(DECISION_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <span className="muted">{rows.length} shown</span>
                  </div>
                  <div className="table-scroll">
                    <table className={`allocation-table ${view}`}>
                      <thead>
                        <tr>
                          {view === "prospects" ? (
                            <>
                              <th>Prospect</th>
                              <th>P50 resource</th>
                              <th>Drilling cost (base)</th>
                              <th>Working interest</th>
                              <th>Required decision</th>
                            </>
                          ) : (
                            <>
                              {(
                                ["name", "decision", "npv", "capital"] as const
                              ).map((k) =>
                                k === "decision" ? (
                                  <th key={k}>Decision</th>
                                ) : (
                                  <th
                                    key={k}
                                    aria-sort={
                                      sort === k
                                        ? descending
                                          ? "descending"
                                          : "ascending"
                                        : "none"
                                    }
                                  >
                                    <button
                                      onClick={() => {
                                        setSort(k);
                                        setDescending(
                                          sort === k
                                            ? !descending
                                            : k !== "name",
                                        );
                                      }}
                                    >
                                      {k === "name"
                                        ? "Prospect"
                                        : k === "capital"
                                          ? "Capital required"
                                          : "Expected NPV"}{" "}
                                      {sort === k
                                        ? descending
                                          ? "↓"
                                          : "↑"
                                        : ""}
                                    </button>
                                  </th>
                                ),
                              )}

                              <th>P(positive NPV)</th>
                              <th>Constraint / change</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(({ p, d, option }) => {
                          const requirement = requiredDecision(
                            tableInput!.constraints,
                            p.prospect_id,
                          );
                          const prior =
                            baselineScenario?.optimization_result
                              .recommended_portfolio.allocation[p.prospect_id];
                          return (
                            <tr key={p.prospect_id}>
                              <td>
                                <button
                                  className="prospect-link"
                                  onClick={() => {
                                    setSelectedId(p.prospect_id);
                                    setEditing(view === "prospects");
                                  }}
                                >
                                  {p.name}
                                </button>
                                <small>{friendly(p.basin)}</small>
                              </td>
                              {view === "prospects" ? (
                                <>
                                  <td>
                                    {p.resource_estimate.p50.toLocaleString()}{" "}
                                    {p.resource_estimate.unit}
                                  </td>
                                  <td>{money(p.well_cost.base)}</td>
                                  <td>{percent(p.working_interest)}</td>
                                  <td>
                                    {requirement ? (
                                      <Decision value={requirement} />
                                    ) : (
                                      "Optimizer chooses"
                                    )}
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td>{d && <Decision value={d} />}</td>
                                  <td
                                    className={
                                      option && option.expected_npv < 0
                                        ? "negative"
                                        : ""
                                    }
                                  >
                                    {option ? money(option.expected_npv) : "—"}
                                  </td>
                                  <td>
                                    {option
                                      ? money(option.capital_required)
                                      : "—"}
                                  </td>

                                  <td>
                                    {option
                                      ? percent(option.probability_positive_npv)
                                      : "—"}
                                  </td>
                                  <td>
                                    {requirement &&
                                      `Required ${DECISION_LABELS[requirement]}`}
                                    {prior && d && prior !== d ? (
                                      <div>
                                        {DECISION_LABELS[prior]} →{" "}
                                        {DECISION_LABELS[d]}
                                      </div>
                                    ) : (
                                      !requirement && "—"
                                    )}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {rows.length === 0 && (
                      <p className="empty-row">
                        No matching prospects. Clear the filters or add a
                        prospect.
                      </p>
                    )}
                  </div>
                </section>
              )}
              {view === "allocation" && scenario && (
                <Frontier
                  scenario={scenario}
                  selected={selectedPoint}
                  onSelect={setSelectedPoint}
                />
              )}
              {view === "allocation" && comparison}
              {view === "scenarios" && (
                <>
                  {analysis && (
                    <ScenarioComparison
                      analysis={analysis}
                      onSelect={(s) => {
                        setScenarioName(s);
                        setSelectedPoint(null);
                        navigate("allocation");
                      }}
                    />
                  )}
                  <PriceEditor input={input} onChange={mutate} />
                </>
              )}
              {view === "locations" && (
                <>
                  <ErrorBoundary
                    fallback={
                      <p role="alert">
                        The map could not load. Your inputs and results are
                        still available in Prospects and Allocation.
                      </p>
                    }
                  >
                    <Suspense
                      fallback={<p role="status">Loading field map...</p>}
                    >
                      <Development
                        key={sample && !saved && !stale ? "public" : "local"}
                        input={input}
                        analysis={stale ? null : analysis}
                        point={stale ? null : point}
                        scenario={stale ? undefined : scenario}
                        publicSample={!!sample && !saved && !stale}
                        busy={busy || !!conflict || active(job)}
                        plan={plan}
                        onPlan={setPlan}
                        onOpen={(id) => {
                          setSelectedId(id);
                          setEditing(stale || !analysis);
                        }}
                        onScenario={(name) => {
                          setScenarioName(name);
                          setSelectedPoint(null);
                        }}
                        onCopy={(copy) => {
                          if (
                            dirty &&
                            !window.confirm(
                              "Open a new case from these unsaved inputs? Save the current portfolio first if you need to keep both versions.",
                            )
                          )
                            return;
                          switchPortfolio(copy);
                          setNotice(
                            "Separate drill case created. Review costs and mandates, then run analysis.",
                          );
                        }}
                        onAdd={(p) => {
                          mutate({
                            ...input,
                            prospects: [...input.prospects, p],
                          });
                          setSelectedId(p.prospect_id);
                          setEditing(true);
                        }}
                      />
                    </Suspense>
                  </ErrorBoundary>
                  {sample && analysis && point && !stale && (
                    <section className="panel">
                      <h2>Subsurface illustration</h2>
                      <p className="muted">
                        Synthetic sample geometry, not a geological
                        interpretation or source of the economic estimates.
                      </p>
                      <button onClick={() => setSpatial3d(!spatial3d)}>
                        {spatial3d
                          ? "Close subsurface view"
                          : "Open 3D illustration"}
                      </button>
                      {spatial3d && (
                        <ErrorBoundary
                          fallback={
                            <p role="alert">
                              3D is unavailable. Use the field map.
                            </p>
                          }
                        >
                          <Suspense fallback={<p>Loading 3D illustration…</p>}>
                            <Subsurface
                              sample={sample}
                              prospects={analysis.input.prospects}
                              decisions={point.allocation}
                            />
                          </Suspense>
                        </ErrorBoundary>
                      )}
                    </section>
                  )}
                </>
              )}
              {view === "reports" && (
                <>
                  {saved && (
                    <details className="panel run-history">
                      <summary>
                        Saved runs and comparison ({jobs.length})
                      </summary>
                      <label className="field">
                        <span>Compare current results with</span>
                        <select
                          disabled={busy || !analysis}
                          value={baselineId}
                          onChange={(e) => {
                            setBaselineId(e.target.value);
                            const id = e.target.value;
                            const epoch = workspaceEpoch.current;
                            setBaseline(null);
                            if (id)
                              perform(async () => {
                                const result = await api.result(id);
                                if (workspaceEpoch.current === epoch)
                                  setBaseline(result);
                              });
                          }}
                        >
                          <option value="">No comparison</option>
                          {jobs
                            .filter(
                              (j) => j.status === "completed" && j.id !== runId,
                            )
                            .map((j) => (
                              <option key={j.id} value={j.id}>
                                {new Date(j.created * 1000).toLocaleString()} ·{" "}
                                {j.id.slice(0, 8)}
                              </option>
                            ))}
                        </select>
                      </label>
                      {baselineScenario && point && (
                        <p>
                          Expected NPV change:{" "}
                          <strong>
                            {money(
                              point.expected_npv -
                                baselineScenario.optimization_result
                                  .recommended_portfolio.expected_npv,
                            )}
                          </strong>
                          . Decision changes are shown in the allocation table.
                        </p>
                      )}
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>Created</th>
                              <th>Status</th>
                              <th>Progress</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {jobs.map((j) => (
                              <tr key={j.id}>
                                <td>
                                  {new Date(j.created * 1000).toLocaleString()}
                                </td>
                                <td>{friendly(j.status)}</td>
                                <td>{Math.round(j.progress * 100)}%</td>
                                <td>
                                  {j.status === "completed" ? (
                                    <button
                                      onClick={() =>
                                        perform(() => showHistoricalRun(j))
                                      }
                                    >
                                      Open run
                                    </button>
                                  ) : j.status === "failed" ||
                                    j.status === "cancelled" ? (
                                    <span>
                                      Review inputs, then Run analysis
                                    </span>
                                  ) : (
                                    j.message
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {!jobs.length && (
                        <p className="muted">
                          Save and run this portfolio to build an analysis
                          history.
                        </p>
                      )}
                    </details>
                  )}
                  <section className="panel">
                    <h1>Analysis report</h1>
                    <div className="actions report-actions">
                      <button
                        onClick={() =>
                          download(
                            "portfolio.json",
                            JSON.stringify(input, null, 2),
                          )
                        }
                      >
                        Export inputs
                      </button>
                      <button
                        disabled={!analysis}
                        onClick={() =>
                          download(
                            "analysis.json",
                            JSON.stringify(analysis, null, 2),
                          )
                        }
                      >
                        Export full run
                      </button>
                      <button disabled={!point} onClick={exportCsv}>
                        Export allocation CSV
                      </button>
                      <button
                        disabled={!analysis}
                        onClick={() => window.print()}
                      >
                        Print / PDF
                      </button>
                    </div>
                    {analysis && point && (
                      <>
                        <h2 className="report-name">{analysis.input.name}</h2>
                        <p>
                          {scenario?.scenario_name} ·{" "}
                          {new Date(analysis.generated_at).toLocaleString()}
                        </p>
                        <Metrics point={point} />
                        <dl className="facts">
                          <div>
                            <dt>Model version</dt>
                            <dd>{analysis.model_version}</dd>
                          </div>
                          <div>
                            <dt>Random seed</dt>
                            <dd>{analysis.input.random_seed}</dd>
                          </div>
                          <div>
                            <dt>Discount rate</dt>
                            <dd>{percent(analysis.input.discount_rate)}</dd>
                          </div>
                          <div>
                            <dt>Input fingerprint</dt>
                            <dd className="hash">{analysis.input_hash}</dd>
                          </div>
                        </dl>
                        <h3>
                          {selectedPoint
                            ? "Selected frontier alternative"
                            : "Recommended allocation"}
                        </h3>
                        <div className="table-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th>Prospect</th>
                                <th>Decision</th>
                                <th>Capital</th>
                                <th>Expected NPV</th>
                              </tr>
                            </thead>
                            <tbody>
                              {analysis.input.prospects.map((p) => {
                                const d = point.allocation[p.prospect_id];
                                const o = scenario?.prospect_results.find(
                                  (r) => r.prospect_id === p.prospect_id,
                                )?.decision_comparison.options[d];
                                return (
                                  <tr key={p.prospect_id}>
                                    <td>{p.name}</td>
                                    <td>{DECISION_LABELS[d]}</td>
                                    <td>{money(o?.capital_required ?? 0)}</td>
                                    <td>{money(o?.expected_npv ?? 0)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <details className="report-notes">
                          <summary>Method and assumptions</summary>
                          <ul className="methodology">
                            {analysis.methodology.map((m) => (
                              <li key={m}>{m}</li>
                            ))}
                          </ul>
                        </details>
                        <details className="report-notes">
                          <summary>Prospect sources</summary>
                          {analysis.input.prospects.map((p) => (
                            <p key={p.prospect_id}>
                              <strong>{p.name}:</strong> {p.assumption_source}
                            </p>
                          ))}
                        </details>
                      </>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </main>
      </div>
      {settings && input && (
        <Drawer
          title="Assumptions & constraints"
          onClose={() => setSettings(false)}
        >
          {fields.length > 0 && (
            <ul role="alert" className="import-errors">
              {fields.map((f) => (
                <li key={f.field}>
                  {f.field.replace(/^input\./, "")}: {f.message}
                </li>
              ))}
            </ul>
          )}
          <PortfolioSettings input={input} onChange={mutate} />
          <button
            disabled={busy || !!conflict || !user}
            onClick={() => perform(save)}
          >
            Validate & save
          </button>
        </Drawer>
      )}
      {selected && input && (
        <Drawer title={selected.name} onClose={() => setSelectedId(null)}>
          {editing && fields.length > 0 && (
            <ul role="alert" className="import-errors">
              {fields
                .filter((f) => f.field.includes("prospects"))
                .map((f) => (
                  <li key={f.field}>
                    {f.field.replace(/^input\.prospects\.\d+\./, "")}:{" "}
                    {f.message}
                  </li>
                ))}
            </ul>
          )}
          <div className="detail-tabs">
            <button
              aria-pressed={!editing}
              disabled={!selectedEvidence}
              onClick={() => setEditing(false)}
            >
              Decision evidence
            </button>
            <button
              aria-pressed={editing}
              disabled={!selectedDraft}
              onClick={() => setEditing(true)}
            >
              Edit assumptions
            </button>
          </div>
          {!editing && selectedEvidence ? (
            <>
              <ProspectEvidence prospect={selected} result={selectedEvidence} />
              {selectedDraft && (
                <RequiredDecision
                  input={input}
                  prospect={selectedDraft}
                  onChange={mutate}
                  label="Required decision for the next run"
                />
              )}
            </>
          ) : (
            <>
              <ProspectEditor
                prospect={selected}
                onChange={editProspect}
                decision={input.decisions?.[selected.prospect_id] ?? null}
                onDecision={(d) =>
                  mutate({
                    ...input,
                    decisions: {
                      ...input.decisions,
                      [selected.prospect_id]: d,
                    },
                  })
                }
              />
              <button
                className="danger-button"
                disabled={input.prospects.length <= 1}
                onClick={() => {
                  const id = selected.prospect_id;
                  const fixed = { ...input.constraints.fixed_decisions };
                  delete fixed[id];
                  const decisions = { ...input.decisions };
                  delete decisions[id];
                  mutate({
                    ...input,
                    prospects: input.prospects.filter(
                      (p) => p.prospect_id !== id,
                    ),
                    decisions,
                    constraints: {
                      ...input.constraints,
                      fixed_decisions: fixed,
                      mandatory_drill:
                        input.constraints.mandatory_drill?.filter(
                          (p) => p !== id,
                        ) ?? [],
                      mandatory_defer:
                        input.constraints.mandatory_defer?.filter(
                          (p) => p !== id,
                        ) ?? [],
                    },
                  });
                  setSelectedId(null);
                }}
              >
                Remove prospect from draft
              </button>
            </>
          )}
        </Drawer>
      )}
    </div>
  );
}
