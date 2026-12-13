# Prospect Engine

A capital-allocation workbench for exploration and production portfolios. Compare drill, farm-out, divest and defer decisions under uncertain resources, costs and commodity prices, inspect the economic evidence, and return to saved runs.

![Allocation workbench](docs/screenshots/allocation-desktop.png)

## What ships

- Regional field map with selectable prospects, field and infrastructure overlays, hub comparisons, pairwise distances and editable shared development cases.
- Allocation, scenario comparisons, searchable prospects, accessible detail dialogs, editable assumptions, required decisions and an optional 3D sample illustration.
- Validated CSV/JSON intake, explicit units and source labels, browser draft recovery, saved portfolio revisions, immutable analysis snapshots, stale-result indicators, run comparisons, JSON/CSV exports and printable reports.
- Reproducible Monte Carlo simulation and constrained mixed-integer optimization. The objective is **expected NPV minus downside penalty times expected loss**, where expected loss is the average of `max(-portfolio NPV, 0)` over all draws. No infeasible fallback is presented as an allocation.
- Same-origin API, durable SQLite queue and separate bounded worker. Production requires OIDC authentication and an explicit subject allowlist.

Samples are illustrative, precomputed with the same model and response contract as live analyses. Benchmark defaults are unverified assumptions and must be replaced with asset data before a capital decision.

## Explore regional development

![Permian sample with public field outlines and shared facility costs](docs/screenshots/field-map.png)

Choose **Explore map** for either sample, or **Field map** in your own portfolio. The closest two sites start selected. Choose a hub, select prospects by map marker, table or radius, then use **Fit group**. Pan, pinch, use the zoom buttons, or hold Ctrl or Command while scrolling. The numbered pins separate when they overlap. Distances always use original coordinates. Click the map to measure a point from the hub. A pin can become a draft prospect after you choose a basin. Verify location and economics before running.

**Measure** lets you trace a path across any combination of public features, existing prospects and unmarked points without changing the portfolio. The ruler compares the traced distance with the direct endpoint distance. For two selected prospects, start and finish on their numbered markers and choose **Use ...% extra length** to apply the detour to the cost assumption. This sets the percentage for later selections too. Only that percentage carries into the case. GeoJSON link geometry stays straight.

**Layers** offers USGS topographic and aerial tiles, oil and gas field polygons, crude trunk lines, Gulf platforms and Gulf pipeline segments. Pick a feature or browse the returned names. Polygon centers and line midpoints are approximate reference points. No reserves, access, connectivity, production, permitting, capacity or drilling rights are inferred. These are live service requests for published reference datasets. The timestamp is the retrieval time. Coverage varies by region and dataset vintage. Each overlay requests up to 500 records per view and indicates when more may exist. Zoom in to narrow the query.

Unedited public samples request online layers by default. Private portfolios, new drafts and edited samples start offline, with local US state and county boundaries. Online layers disclose the viewed area and network address to the selected services. The map does not send prospect names, financial inputs or account details. **Go offline** stops additional map requests. Offline coverage is limited outside the US. The map uses Web Mercator and supports latitudes up to about 85 degrees.

### Test a shared facility

- **Direct to hub** gives every satellite a separate connection. **Shortest network** constructs a minimum spanning tree over all selected sites. It permits connections through intermediate sites and minimizes straight-line length. Neither option evaluates a buildable route or hydraulic constraints.
- Great-circle miles use a spherical Earth. Each incoming link costs its distance multiplied by the length allowance and unit cost. The receiving satellite pays for that link and retains its nonshared facility cost. The hub retains its own facilities and pays the expansion cost. Each cost is weighted by the applicable working interest.
- Net savings equal avoided satellite capital less connections and expansion. Break-even unit cost divides the avoided capital net of hub expansion by working-interest-weighted construction miles. The example rates, percentages and routing allowance are editable placeholders. Replace them with estimates for your area.
- The nearby pairs list compares both hub directions and shows up to three pairs by estimated net capital savings within the chosen radius. It excludes conflicting drill mandates, duplicate positions and mixed fluid or onshore/offshore pairs. There is no global group optimization.
- Expected NPV change compares the selected group's drill options plus net upfront savings against the displayed allocation for those sites. All other decisions stay fixed in this screen. Price cards use each scenario's recommendation, except for a selected frontier alternative in the current scenario. Risk, peak throughput, operating changes and any knock-on constraints require additional analysis.
- **Export GeoJSON** records the proposed geometry, assumptions and estimates. **Create drill case** makes a separate editable portfolio that adjusts gross facility costs and requires the group to drill. Review it and run analysis to reoptimize the remaining prospects under the original constraints. The map selection itself lasts for the working session.

Map sources include [USGS The National Map](https://www.usgs.gov/the-national-map-data-delivery), [DOE NETL NATCARB Atlas V](https://arcgis.netl.doe.gov/server/rest/services/Hosted/Oil_Gas_Atlas5_v3_final/FeatureServer/0), [EIA pipeline data hosted by NETL](https://arcgis.netl.doe.gov/server/rest/services/Hosted/EIA_pipeline_data/FeatureServer/2), [BOEM and BSEE Gulf infrastructure](https://gis.boem.gov/server/rest/services/BOEM_BSEE/GOA_Layers/FeatureServer), and [2017 US Census boundaries via US Atlas](https://github.com/topojson/us-atlas). Interactive maps use [Leaflet](https://leafletjs.com/).

## Run locally

Docker Desktop / Docker Engine with Compose:

```sh
docker compose up --build -d --wait
```

Open http://localhost:8080. The default stack is bound to loopback and uses a local development identity. It persists saved work in the `prospect-data` volume. `docker compose down` preserves that volume; do not add `-v` unless you intend to delete the data.

For source development use Python 3.13 and Node 24, with three terminals:

```sh
cd backend
python -m venv .venv
# Activate .venv (Windows: .venv\Scripts\Activate.ps1; Unix: source .venv/bin/activate)
pip install -r requirements.lock
pip install -e . --no-deps
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```sh
cd backend
# Activate the same environment
python -m app.worker
```

```sh
cd frontend
npm ci
npm run dev
```

Vite at http://127.0.0.1:5173 proxies `/api` to port 8000. There is no browser-specific API hostname or CORS dependency. A backend without a worker can save portfolios but cannot execute analyses; `/api/ready` detects that condition.

## Verify

```sh
# Backend, from backend/
pip install pytest pip-audit
python -m pytest -q
python -m pip_audit -r requirements.lock
python scripts/generate_types.py --check

# Frontend, from frontend/
npm test
npm run build
node scripts/check-build.mjs
npm audit --audit-level=high
npx playwright install chromium
npm run test:e2e
```

Browser tests target the production Compose stack at port 8080. Set `E2E_BASE_URL` to test another local instance. They cover sample navigation, responsive detail, accessibility, live run completion, reload recovery, stale inputs, failed constraints, and export. GitHub Actions repeats these gates on Linux and builds/tests the actual containers.

When model logic changes, run `python scripts/generate_demo_data.py` from `backend/`. This regenerates both `analysis.json` samples and their `demo_input.json` inputs. Then regenerate the TypeScript API contract with `python scripts/generate_types.py`. Commit fixtures, types and lockfiles with the code.

## Model boundaries

Model 2.1.1 applies partner carry to sampled drilling and completion costs so a fully carried well retains matched operating expense draws. Facilities remain uncarried.

The model samples log volumes using separate spreads above and below the median so the population quantiles match all three supplied resource estimates. Simulated sample percentiles vary with the draw count. For operating expenses, supply an `operating_cost` distribution with an explicit `unit` of `USD/BOE` or, for gas, `USD/MCF`. Earlier `opex_per_boe` inputs retain their historical per-MCF interpretation for MCF/BCF resources. Saved results retain their original input, model version, and fingerprint.

All currency is USD. Gas uses $/MCF and 6 MCF/BOE when converting BOE gas volumes. P10/P50/P90 use the petroleum exceedance convention: P10 is the high outcome. The model normalizes decline profiles to sampled recoverable volumes, applies year-end discounting, working-interest operating costs and tax on positive operating income.

Commodity innovations are shared across prospects; resource/cost draws are independent between prospects. Alternative decisions and price scenarios use matched draws. No basin-level geological correlation, financing, depreciation, abandonment liability or future defer option value is implied. Review the full methodology embedded in every exported result. IRR summaries include only draws with a unique conventional IRR; payout summaries include only draws that pay out within modeled life. Coverage probabilities are exported alongside them.

Capital constraints apply to **expected** required capital, not a worst-case cash requirement. Farm-out carry applies to retained drilling/completion capital, not facilities. Divest includes a fixed transaction cost even if closing fails. Unsupported NGL decks, promoted interest and lease-expiry risk terms are rejected rather than silently ignored.

Workload limits: 40 prospects, 5 scenarios, 100-10,000 simulations, a bounded combined simulation horizon, 20 seconds per solver attempt and 300 seconds per queued analysis. A limit produces a failed run with no new verified allocation. Existing results remain visible as prior snapshots.

## Production deployment

See [the deployment, backup and rollback runbook](ops/PRODUCTION.md), [architecture](ARCHITECTURE.md), and [the implementation ledger](IMPLEMENTATION.md). Production configuration is intentionally separate from local development. Choose a host, HTTPS domain and OIDC provider before deploying externally; copying the local configuration to a public listener is not a production deployment.

Licensed under the repository's [Business Source License](LICENSE).
