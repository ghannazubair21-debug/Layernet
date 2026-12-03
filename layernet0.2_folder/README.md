# LayerNet 2.0 — FYP-I 40% working prototype

This folder is a **self-contained, runnable** prototype of LayerNet scoped to the
FYP-I evaluation (40%). It sits inside the main LayerNet repository but does not
import, read or modify anything outside this folder at runtime. The main LayerNet
project (the ~75% implementation at the repository root) is unchanged.

It covers 5 layers and 11 components:

| Layer | Component | Where to see it |
|---|---|---|
| L1 Presentation | UI & navigation | sidebar / mobile menu on every page |
| | Transaction input form | **Analyze transaction** (`/analysis`) |
| | Input validation | submit the form empty or with bad values |
| L2 Application | Backend & core APIs | `/api/transactions`, `/api/analytics`, `/api/auth/*`, `/api/health` |
| L3 Data | Database persistence | records survive a server restart (embedded PostgreSQL) |
| | Basic authentication | **Create account** / **Sign in**; every page and API needs a session |
| | Frontend–backend–DB integration | form → API → database → result page → history |
| L4 Intelligence | Rules-based scoring (baseline v1.1) | result page: score, contributions, decision |
| | Basic behavioural analysis (display only) | result page: **Behavioural context** panel |
| | Initial ML research (recorded evidence) | **ML research** (`/research`) |
| L5 Output | Results, dashboard, history, analytics, initial testing | `/transactions/[id]`, `/dashboard`, `/history`, `/analytics`, `npm test` |

**Bulk ingestion** (branch `feat/fyp1-bulk-ingestion`) adds CSV/JSON upload with a
preview before anything is saved, an external API with scoped, hashed, revocable
keys, a database-backed chunked batch engine, batch dashboards and a priority
queue. Every bulk row is scored on the server by the same rules baseline v1.1.
See `BULK_INGESTION.md`.

| Area | Feature | Where to see it |
|---|---|---|
| Bulk ingestion | Upload, preview, confirm, progress, results, failed-row reasons | **Bulk ingestion** (`/batches`, `/batches/new`, `/batches/[id]`) |
| | Priority queue across batches | **Priority queue** (`/suspicious`) |
| | External API and key management | **API access** (`/integrations`), `/api/v1/batches` |

The **FYP-II roadmap** page (`/roadmap`) describes the remaining 60%. Nothing on it
is clickable or presented as working.

## What it does and does not claim

- Live scores come from the **rules baseline v1.1**, copied byte-for-byte from the
  main project (`lib/fraudAnalysis.ts`, `lib/riskBands.ts`). Thresholds are
  unchanged: Needs review ≥ 60, Block ≥ 85. The score is an **uncalibrated
  heuristic priority**, not a fraud probability.
- Behavioural context (account history, device and location change) is shown for
  the analyst but **does not change the score**.
- **No machine-learning model runs in this app.** The ML research page shows
  results recorded in the main project's `ml/reports/`. No training was done for
  this prototype.
- The database starts empty. There is no seeded or sample data; every record is
  one you enter or upload.
- Bulk processing is measured at 10,000 rows on the **local** embedded database
  only, not on a hosted deployment. See `BULK_INGESTION.md` §8.

## Run it locally (Windows PowerShell)

Requirements: Node.js 22 or newer and npm. Check with `node -v`.

From a fresh clone of the repository on the `fyp-40-percent-demo` branch:

```powershell
git clone --branch fyp-40-percent-demo https://github.com/ghannazubair21-debug/Layernet.git LayerNet-FYP1
```

```powershell
cd .\LayerNet-FYP1\layernet0.2_folder
```

```powershell
npm install
```

```powershell
npm run setup
```

```powershell
npm run dev
```

Then open **http://127.0.0.1:3040** and choose **Create account**.

`npm run setup` creates `.env.local` with a freshly generated random pseudonymisation
key. It never overwrites an existing file and never prints the key.

To run the optimised production build instead of the dev server:

```powershell
npm run build
```

```powershell
npm start
```

This serves the app at the same address: http://127.0.0.1:3040.

The first account creation can take several seconds, because the embedded database
is initialised on first use. Later requests are fast.

### Checks

```powershell
npm test
```

```powershell
npm run test:perf
```

```powershell
npm run lint
```

```powershell
npm run typecheck
```

### What needs the internet

| Step | Internet? |
|---|---|
| `git clone`, `npm install` | **Yes**, once |
| `npm run setup`, `npm run dev`, `npm run build`, `npm start`, `npm test` | No |
| Using the app (pages, fonts, database, scoring) | No. Fonts are bundled, and the database is embedded PostgreSQL ([PGlite](https://pglite.dev)) stored in `.data/pglite` |
| Optional hosted deployment (Vercel + Neon) | Yes. See `DEPLOYMENT_VERCEL.md` |

To start again with an empty database, stop the server and delete the `.data`
folder inside `layernet0.2_folder`. It only holds your local demo records.

## Configuration

See `.env.example`. Locally nothing but `LAYERNET_PSEUDONYM_KEY` is needed, and
`npm run setup` writes it. `.env.local` and `.data/` are git-ignored.

## Further documents

- `SOURCE_INVENTORY.md`: each component mapped to its source files and their origin
  in the main project (verbatim copy, adapted or new).
- `ACCEPTANCE_REPORT.md`: acceptance criteria per layer and the evidence for each.
- `BULK_INGESTION.md`: bulk ingestion architecture, upload workflow, API, database
  changes, batch engine, security assessment, measured performance and limitations.
- `DEPLOYMENT_VERCEL.md`: how this folder could be deployed as a separate Vercel
  project. Nothing is deployed automatically.
