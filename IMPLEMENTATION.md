# Production implementation ledger

Scope: every recommendation in the 2026-09-10 production review. Branch: `codex/production-readiness`.

## Acceptance gates

- [x] Compiled Tailwind, valid tokens, readable and responsive production UI.
- [x] Validated complete inputs, row-level import feedback, editable benchmark assumptions and units.
- [x] Shared typed analysis contract for samples and real runs; every scenario and prospect result available.
- [x] Allocation-first workspace, labeled navigation, sortable/filterable table, explainable alternatives, overrides and comparison.
- [x] Accessible charts/maps/detail, keyboard use, reduced motion, no clipped content; visual browser QA.
- [x] Correct constrained optimizer; explicit infeasible/timeout statuses and independent feasibility validation.
- [x] Correct portfolio distributions and frontier, explicit risk objective, reproducible shared/independent uncertainty.
- [x] Versioned saved portfolios/runs, draft recovery, stale-result indication, exports with provenance.
- [x] Authenticated bounded jobs, progress/cancel/retry, quotas, structured errors and monitoring.
- [x] Production containers, lockfiles, same-origin API, persistent storage, tested backup/restore.
- [x] CI, browser regression/accessibility tests, numerical benchmarks, dependency scan, deployment and rollback procedure.
- [x] Fresh demo fixtures, lazy datasets/3D, measured production performance.
- [x] Final Linux container/CI check and release evidence.
- [ ] External deployment: host, HTTPS domain, OIDC registration and operational destinations have not been supplied.

## Design plan

The product is a capital-allocation workbench for E&P analysts. Use a compact labeled navy sidebar, pale blue-gray work surface, white tables, ink text, and blue actions. Palette: canvas #F3F6FA, surface #FFFFFF, ink #172B45, muted #53657B, action #225ACB, navigation #142B45. Decision colors remain semantic. Use Segoe UI/system sans-serif, 14–16px body, tabular numbers, 13px minimum chart labels. Tables carry density, with a single clear recommendation band above them. Keep maps and dark subsurface scenes secondary. All primary information is left aligned. Avoid promotional hero effects in the workbench.

Layout: header (portfolio/run/scenario/save/run), labeled navigation, main allocation table, accessible prospect drawer; compact frontier and run comparison beneath the table. Mobile uses horizontal navigation and full-width detail. No meaning is conveyed solely by color or animation.

This is tailored to comparing economic decisions; the table, constraints and downside explanations take priority over generic dashboard cards.

## Verification evidence — 2026-09-10

Local backend: 50 tests passing, including exhaustive optimizer comparison, infeasible/concentration/basin cases, random-stream checks, conventional IRR roots, authenticated ownership boundaries, worker timeouts, interrupted-run recovery and backup restoration. Three upstream deprecation warnings remain; they do not fail tests.

Frontend: 23 unit/fixture/import tests passing. Four browser scenarios pass, including zero axe violations on the sampled allocation/detail views, 1440/1024/768/390-pixel layouts, a real queued analysis, exact result recovery after reload, exports and a failed infeasible run. The result table uses the immutable run input; prospect input editing uses the draft. Sample markers are separated with leaders and a synchronized accessible table.

Build: initial JavaScript approximately 78 KB gzip (previously approximately 320 KB); lazy sample data and 3D chunks are excluded. The enforced initial-JS budget is 110 KB gzip. Tailwind is compiled. Both dependency scanners reported no known vulnerabilities on this date. The production Compose configuration parses.

The local Docker Linux engine did not start. Linux CI successfully built the production images, exercised the packaged browser workflow, created and restored a database backup, restarted the full stack, and verified saved-result fingerprints. [Verified CI run](https://github.com/bdavis37-tal/prospect-engine/actions/runs/34519975175). This ledger does not claim a live OIDC deployment, independent asset-data validation, multi-host availability or configured off-host operations.

The final additional browser test verifies recovery of an edited sample across new-portfolio navigation and reload. It passes against the compiled production build. Screenshots from that build are saved in `docs/screenshots/`.

## Allocation and recovery verification — 2026-11-22

Model 2.1 regenerates both sample portfolios using an asymmetric log-volume fit through all three input quantiles. Operating costs carry a quote unit, and legacy gas inputs preserve their historical dollar-per-MCF basis. Historical completed run exports keep their original bytes. Jobs queued under the previous model require resubmission.

Local verification: 56 backend tests, 23 frontend tests and nine Playwright scenarios passed. Browser tests used compiled assets, the nginx content security policy, a real API/worker and an isolated SQLite database. Coverage includes stale and legacy draft conflicts, JSON import with a prior run, template CSV import, and the exact deltas and prospect decisions shown in the [frontier comparison](docs/screenshots/frontier-comparison.png). The production build, initial bundle budget, generated API types and both dependency audits passed. The Docker engine was unavailable locally.

## Workbench and model 2.1.1 verification, 2026-12-11

The workbench separates editable prospect inputs from allocation results. It
keeps saved work above samples and puts the scenario comparison ahead of the
price editor. Reports expose saved runs first and include methodology and
sources in print. The 3D illustration follows the selected allocation.

Model 2.1.1 applies carry to sampled drilling and completion costs. Previously,
full carry skipped two cost distributions and could shift operating expense
draws. A regression test checks matched cash flows and facility costs. Only the
drill case needs the full IRR, payout and histogram summaries. The regenerated
Permian and Gulf samples retained their input hashes, recommended decisions,
expected NPV and capital deployed to the cent in all ten scenarios.

Local checks passed on Windows with 58 Python tests, 23 frontend tests and
12 Playwright tests in Google Chrome. The compiled frontend used the nginx
content security policy through a local proxy, the API and a worker with a
disposable SQLite database. A backup and restore preserved both completed
result hashes. The production build, entry bundle budget, generated types and
both dependency audits passed. The Docker engine was offline. Container
restart and live OIDC sign-in remain unverified here.

## Regional field development

The field map loads on demand. Users can explore public field outlines and infrastructure,
measure detours, compare a hub with a minimum spanning tree, and export the geometry.
The map estimates net upfront facility and line costs and compares drilling with the
displayed allocation. A separate draft carries revised costs and drill mandates into
the existing worker. The source portfolio stays unchanged. Private work starts offline.

The illustrative Reeves County pair is 0.91 miles apart. At $150,000 per mile,
60% avoided satellite facilities, no hub upgrade and 20% extra length, the sample
saves about $76,900 against building separately. A hypothetical 1.73-mile route
instead adds about $19,900. The base case still favors the original farm-outs.
These are screening assumptions. The app does not model hydraulic capacity,
rights of way, construction timing or access to third-party assets.

Local verification covered 58 Python tests, 30 frontend tests and 16 Chrome tests
including targeted reruns. The two-run analysis check needed a longer overall time
budget on this host. Both worker assertions retain their individual 90-second limits.
Live Chrome checks covered USGS tiles, NETL fields, crude lines, Gulf platforms
and pipelines. External layers can time out and replies can be partial. The local
boundaries, measurements and screening calculations remain available. The
production build, entry budget and generated types passed. No container deployment
or provider availability guarantee was tested.
