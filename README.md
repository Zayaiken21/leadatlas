# LeadAtlas

Business discovery, website verification, and opportunity scoring for website development prospecting.

LeadAtlas finds businesses in a chosen area, checks whether each one has a usable official website, records how confident it is that the business is active, and produces an explainable score showing how strong a website-sales opportunity it is.

It is a prospecting tool, not a directory. Nothing is presented as complete coverage. Every record carries its source, retrieval time, and confidence.

## What works in this release

- **Discovery** through OpenStreetMap's Overpass API, for 15 categories (see `CATEGORY_TAGS` in `backend/app/sources/overpass.py`).
- **Deduplication** by name similarity and distance, and by shared website domain.
- **Website detection**: classifies social-only, directory-only, no website, inaccessible, TLS error, needs improvement, and official verified. Checks HTTPS, mobile viewport, and contact or booking cues. Respects robots.txt.
- **Activity classification** from supplied evidence (verified active, likely active, uncertain, temporarily or permanently closed, duplicate). Website unavailability alone never marks a business closed.
- **Explainable opportunity score** (0–100) with per-factor explanations, and the bands 90+, 75–89, 60–74, 40–59, and 0–39.
- **Lead status and notes** on each business.
- **Exports** (CSV and JSON). Source-data fields are only exported when the source licence permits them, and attribution is included.
- **Dashboard** with stats computed from stored records. Empty databases show zeros.
- **Tests** for matching, activity, scoring, website verification, discovery and failure handling, export permissions, and the API.

## Stage 2: performance checks

- **PageSpeed Insights** mobile performance score (0–100) for reachable official websites. Off by default; enable with `PAGESPEED_ENABLED=true`, optionally with `PAGESPEED_API_KEY`.
- A failed or unavailable PageSpeed call never fails verification. The reason is stored in `website_performance_error`.
- The performance score feeds the opportunity score: below 50 adds 10 points.

**Upgrading an existing database:** the schema is created with `create_all`, which does not alter existing tables. For a development SQLite file, delete `leadatlas.db` and re-run. Production needs a proper migration (Alembic is the next step).

## Not yet built

- Additional discovery sources beyond Overpass. The adapter contract is in place.
- A second independent method for confirming that a business has no website. Until one exists, no-website results stay at "low" confidence.
- Background workers, job cancellation, and retry scheduling. Jobs currently run synchronously.
- Authentication, roles, and rate limiting.
- Schema migrations (Alembic). Required before any production deployment that already holds data.
- Proposal generation, interactive globe and maps, and the education centre.
- Business-level consent and suppression tracking for CRM outreach.

## Repository layout

```
backend/
  app/
    config.py          settings from environment
    db.py              SQLAlchemy engine and session
    models.py          Business, DiscoveryJob, lead statuses
    matching.py        name normalisation and duplicate detection
    verification.py    website checks, robots.txt, classification
    activity.py        activity classification from evidence
    scoring.py         explainable opportunity score
    services.py        discovery, verification and scoring workflows
    exports.py         CSV and JSON with licence-aware fields
    routers.py         REST API
    main.py            FastAPI app
    sources/
      base.py          SourceAdapter contract and registry
      overpass.py      OpenStreetMap Overpass adapter
  tests/               pytest suite
frontend/              React + Vite dashboard (source; builds into docs/)
.github/workflows/     CI
docs/                  built dashboard served by GitHub Pages from main
```

## Setup

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env        # then set CONTACT_EMAIL
uvicorn app.main:app --reload
```

API docs are at http://localhost:8000/docs.

### Frontend

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

Set `VITE_API_URL` if the API is not at `http://localhost:8000`.

### Tests

```bash
cd backend && pytest -q
```

Tests never touch the network. Website checks and provider failures use fake fetchers and adapters.

## API overview

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/categories` | Categories each source supports |
| POST | `/api/discovery/jobs` | Run a discovery job `{category, area_name, limit}` |
| GET | `/api/discovery/jobs` | Recent jobs with counts and status |
| GET | `/api/businesses` | List with filters: `country`, `category`, `activity_status`, `website_status`, `q`, `min_score`, `limit`, `offset` |
| GET | `/api/businesses/{id}` | One business with score explanations |
| PATCH | `/api/businesses/{id}` | Set `lead_status` or `notes` |
| POST | `/api/businesses/{id}/verify-website` | Run the website check |
| POST | `/api/businesses/{id}/activity` | Submit dated evidence and closure flags |
| GET | `/api/stats` | Counts computed from stored records |
| GET | `/api/export?format=csv\|json` | Licence-aware export |

## Website statuses

`no_website`, `inaccessible`, `technical_error`, `social_only`, `directory_only`, `needs_improvement`, `website_status_uncertain`, `official_verified`, `unchecked`.

Activity statuses: `verified_active`, `likely_active`, `activity_uncertain`, `temporarily_closed`, `permanently_closed`, `duplicate`.

## Deployment

- **Frontend**: GitHub Pages through `.github/workflows/deploy-frontend.yml`. Add `VITE_API_URL` as a repository variable. Enable Pages with the GitHub Actions source.
- **Backend**: on Render, choose New → Blueprint and select this repo (`render.yaml` configures it). Enter `CONTACT_EMAIL` when prompted. Then paste the service URL into the dashboard's Backend connection box.
- **Backend (other hosts)**: any Python host with `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set `DATABASE_URL` to PostgreSQL (for example, Supabase), `CONTACT_EMAIL`, and `CORS_ORIGINS` to the Pages URL. Never commit `.env`.

## Data and licensing

OpenStreetMap data is © OpenStreetMap contributors under ODbL 1.0. Exports include that attribution. Respect the Overpass usage policy. For heavy use, run your own Overpass instance.

Before adding a provider, check its licence for caching, export, and commercial use, and add an adapter that sets `export_fields` and `attribution` accordingly.

## Privacy

Store business-level contact information only. Record consent and suppression status before any outreach, and comply with GDPR, CAN-SPAM, and local marketing rules. LeadAtlas does not send marketing messages.
