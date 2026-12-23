import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

const loadGlobeMap = () => import("./GlobeMapView.jsx");
const GlobeMapView = lazy(loadGlobeMap);

let mapPrefetched = false;
function prefetchGlobeMap() {
  if (mapPrefetched) return;
  mapPrefetched = true;
  loadGlobeMap().catch(() => {
    mapPrefetched = false;
  });
}

const DEFAULT_API =
  import.meta.env.VITE_API_URL ||
  (typeof window !== "undefined" ? window.location.origin : "");

const PAGE_SIZE = 30;

const QUICK_PLACES = [
  "New York",
  "London",
  "Toronto",
  "Lagos",
  "Dubai",
  "Tokyo",
  "Sydney",
  "Paris",
  "São Paulo",
  "Mexico City",
  "Nairobi",
  "Mumbai",
  "Berlin",
  "Singapore",
];

async function api(base, path, options = {}) {
  const cleanedBase = (base || "").replace(/\/+$/, "");
  const response = await fetch(`${cleanedBase}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!response.ok) {
    throw new Error(`${response.status}: ${await response.text()}`);
  }
  return response.json();
}

const STAT_LABELS = [
  ["total_businesses", "Discovered"],
  ["verified_active", "Verified active"],
  ["likely_active", "Likely active"],
  ["without_website", "Without website"],
  ["needs_redesign", "Needs redesign"],
  ["high_priority_opportunities", "High priority"],
  ["countries_covered", "Countries"],
  ["cities_covered", "Cities"],
  ["awaiting_verification", "Awaiting check"],
];

function formatStatus(status) {
  return String(status || "—").replaceAll("_", " ");
}

function websiteTone(status) {
  if (status === "official_verified") return "status-good";
  if (status === "needs_improvement" || status === "social_only" || status === "directory_only") {
    return "status-warn";
  }
  if (status === "inaccessible" || status === "technical_error") return "status-bad";
  return "status-muted";
}

function activityTone(status) {
  if (status === "verified_active" || status === "likely_active") return "status-good";
  if (status === "temporarily_closed") return "status-warn";
  if (status === "permanently_closed") return "status-bad";
  return "status-muted";
}

function displayPhones(b) {
  if (Array.isArray(b.phones) && b.phones.length > 0) return b.phones;
  if (b.phone) return [b.phone];
  return [];
}

export default function App() {
  const [view, setView] = useState("dashboard");
  const apiBase = DEFAULT_API;

  const [stats, setStats] = useState(null);
  const [businesses, setBusinesses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [lastJob, setLastJob] = useState(null);

  const [form, setForm] = useState({ category: "all", area_name: "", limit: 50 });
  const [runScope, setRunScope] = useState("current");
  const [activeCategory, setActiveCategory] = useState("all");
  const [searchFilter, setSearchFilter] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [runningJob, setRunningJob] = useState(false);
  const [verifyingId, setVerifyingId] = useState(null);
  const [verifyFeedback, setVerifyFeedback] = useState({});
  const [verifyingBatch, setVerifyingBatch] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const areaWrapRef = useRef(null);

  const refresh = useCallback(async (overrideJob = null, overrideScope = null) => {
    setError("");
    try {
      const [s, cats, jobs] = await Promise.all([
        api(apiBase, "/api/stats"),
        api(apiBase, "/api/categories"),
        api(apiBase, "/api/discovery/jobs?limit=5").catch(() => []),
      ]);
      const latestJob = overrideJob || (Array.isArray(jobs) && jobs.length > 0 ? jobs[0] : null);
      const effectiveScope = overrideScope || runScope;
      const jobQuery =
        effectiveScope === "current" && latestJob?.id
          ? `/api/businesses?job_id=${encodeURIComponent(latestJob.id)}&limit=1000`
          : "/api/businesses?limit=1000";
      const list = await api(apiBase, jobQuery);

      setStats(s);
      setBusinesses(list.items || []);
      const flat = Object.values(cats).flat();
      setCategories(flat);
      setForm((f) => (f.category ? f : { ...f, category: "all" }));
      if (latestJob) {
        setLastJob(latestJob);
      }
    } catch (err) {
      setStats(null);
      setBusinesses([]);
      setError(`Unable to load data right now. ${err.message}`);
    }
  }, [apiBase, runScope]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Quietly preload the lazy map bundle during browser idle time so opening Map feels instant
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => prefetchGlobeMap(), { timeout: 2200 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(() => prefetchGlobeMap(), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  // Close location suggestions on outside click
  useEffect(() => {
    function handleOutside(e) {
      if (areaWrapRef.current && !areaWrapRef.current.contains(e.target)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Debounced live location autocomplete (keyless Nominatim/Photon proxy)
  useEffect(() => {
    const q = form.area_name.trim();
    if (q.length < 2 || !showSuggestions) {
      if (q.length < 2) setSuggestions([]);
      return undefined;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await api(
          apiBase,
          `/api/discovery/suggest?q=${encodeURIComponent(q)}`,
          { signal: ctrl.signal }
        );
        setSuggestions(Array.isArray(res?.suggestions) ? res.suggestions : []);
      } catch {
        // Ignore aborted or offline suggestion requests
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [apiBase, form.area_name, showSuggestions]);

  async function runAreaJob(areaName) {
    const targetArea = String(areaName || form.area_name || "").trim();
    if (targetArea.length < 2) return;
    setShowSuggestions(false);
    setError("");
    setRunningJob(true);
    setMessage(`Searching ${targetArea}…`);
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 35000);
    try {
      const clampedLimit = Math.max(1, Math.min(1000, Math.round(Number(form.limit) || 50)));
      const job = await api(apiBase, "/api/discovery/jobs", {
        method: "POST",
        signal: ctrl.signal,
        body: JSON.stringify({
          category: form.category || "all",
          area_name: targetArea,
          limit: clampedLimit,
        }),
      });
      if (job.status === "failed") {
        setMessage("");
        setError(job.error_message || `No businesses could be loaded for "${targetArea}". Try a nearby city.`);
        return;
      }
      setLastJob(job);
      setRunScope("current");
      setActiveCategory("all");
      setSearchFilter("");
      setVerifyFeedback({});
      setVisibleCount(PAGE_SIZE);
      const areaNote = job.search_area_label ? ` · ${job.search_area_label}` : "";
      setMessage(
        `Job ${job.status}: fetched ${job.fetched_count}, inserted ${job.inserted_count}, duplicates ${job.duplicate_count}${areaNote}` +
          (job.error_message ? ` — ${job.error_message}` : "")
      );
      await refresh(job, "current");
    } catch (err) {
      setMessage("");
      setError(
        err?.name === "AbortError"
          ? `Search for "${targetArea}" took too long. Please try again or pick a specific city.`
          : err.message
      );
    } finally {
      window.clearTimeout(timer);
      setRunningJob(false);
    }
  }

  async function runJob(event) {
    event.preventDefault();
    await runAreaJob(form.area_name);
  }

  async function runQuickPlace(place) {
    setForm((prev) => ({ ...prev, area_name: place }));
    await runAreaJob(place);
  }

  async function runGlobalSweep() {
    setShowSuggestions(false);
    setError("");
    setRunningJob(true);
    setMessage("Running global sweep across 8 cities and 6 continents…");
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 45000);
    try {
      const job = await api(apiBase, "/api/discovery/global", {
        method: "POST",
        signal: ctrl.signal,
        body: JSON.stringify({
          category: form.category || "all",
          per_area_limit: 20,
        }),
      });
      if (job.status === "failed") {
        setMessage("");
        setError(job.error_message || "Global sweep could not reach any hubs. Please try again.");
        return;
      }
      setLastJob(job);
      setRunScope("current");
      setActiveCategory("all");
      setSearchFilter("");
      setVerifyFeedback({});
      setVisibleCount(PAGE_SIZE);
      const areaNote = job.search_area_label ? ` · ${job.search_area_label}` : "";
      setMessage(
        `Job ${job.status}: fetched ${job.fetched_count}, inserted ${job.inserted_count}, duplicates ${job.duplicate_count}${areaNote}` +
          (job.error_message ? ` — ${job.error_message}` : "")
      );
      await refresh(job, "current");
    } catch (err) {
      setMessage("");
      setError(
        err?.name === "AbortError"
          ? "Global sweep took too long. Please try again in a moment."
          : err.message
      );
    } finally {
      window.clearTimeout(timer);
      setRunningJob(false);
    }
  }

  async function verifyOne(id) {
    setError("");
    setVerifyingId(id);
    setVerifyFeedback((prev) => ({
      ...prev,
      [id]: { tone: "muted", text: "Checking website…" },
    }));
    try {
      const updated = await api(apiBase, `/api/businesses/${id}/verify-website`, {
        method: "POST",
      });
      setBusinesses((prev) => prev.map((b) => (b.id === id ? updated : b)));
      const phoneCount = Array.isArray(updated.phones) ? updated.phones.length : 0;
      const summary = `${formatStatus(updated.website_status)}${
        phoneCount > 0 ? ` · ${phoneCount} phone${phoneCount === 1 ? "" : "s"}` : ""
      }`;
      setVerifyFeedback((prev) => ({
        ...prev,
        [id]: { tone: websiteTone(updated.website_status), text: summary },
      }));
      // Refresh aggregate stats without resetting the updated row view
      api(apiBase, "/api/stats")
        .then((s) => setStats(s))
        .catch(() => {});
    } catch (err) {
      setVerifyFeedback((prev) => ({
        ...prev,
        [id]: { tone: "status-bad", text: err.message || "Check failed" },
      }));
    } finally {
      setVerifyingId(null);
    }
  }

  async function verifyBatch() {
    setError("");
    setVerifyingBatch(true);
    setMessage("Checking websites and extracting public phone numbers…");
    try {
      const targetIds = categoryBusinesses
        .filter((b) => b.website && !b.website_checked_at)
        .slice(0, 15)
        .map((b) => b.id);
      const result = await api(apiBase, "/api/businesses/verify-batch", {
        method: "POST",
        body: JSON.stringify(targetIds.length > 0 ? { ids: targetIds } : { limit: 15 }),
      });
      setMessage(`Checked ${result.checked} website${result.checked === 1 ? "" : "s"}.`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setVerifyingBatch(false);
    }
  }

  const categoryCounts = useMemo(() => {
    const counts = new Map();
    for (const b of businesses) {
      const cat = b.category || "uncategorized";
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [businesses]);

  const categoryBusinesses = useMemo(() => {
    if (activeCategory === "all") return businesses;
    return businesses.filter((b) => b.category === activeCategory);
  }, [businesses, activeCategory]);

  const filteredBusinesses = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return categoryBusinesses;
    return categoryBusinesses.filter((b) =>
      [b.name, b.city, b.address, b.category, ...(b.phones || []), b.phone || ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [categoryBusinesses, searchFilter]);

  const displayedBusinesses = useMemo(
    () => filteredBusinesses.slice(0, visibleCount),
    [filteredBusinesses, visibleCount]
  );

  const displayedStats = useMemo(() => {
    if (runScope !== "current" || !lastJob) return stats;
    const countries = new Set();
    const cities = new Set();
    let verified = 0;
    let likely = 0;
    let noSite = 0;
    let redesign = 0;
    let high = 0;
    let awaiting = 0;
    for (const b of businesses) {
      if (b.country) countries.add(b.country);
      if (b.city) cities.add(`${b.country}\0${b.city}`);
      if (b.activity_status === "verified_active") verified++;
      if (b.activity_status === "likely_active") likely++;
      if (b.website_status === "no_website") noSite++;
      if (b.website_status === "needs_improvement") redesign++;
      if (b.opportunity_score !== null && b.opportunity_score >= 75) high++;
      if (!b.website_checked_at) awaiting++;
    }
    return {
      total_businesses: businesses.length,
      verified_active: verified,
      likely_active: likely,
      without_website: noSite,
      needs_redesign: redesign,
      high_priority_opportunities: high,
      countries_covered: countries.size,
      cities_covered: cities.size,
      awaiting_verification: awaiting,
    };
  }, [runScope, lastJob, stats, businesses]);

  const exportUrl =
    `${(apiBase || "").replace(/\/+$/, "")}/api/export?format=csv` +
    (runScope === "current" && lastJob?.id ? `&job_id=${encodeURIComponent(lastJob.id)}` : "") +
    (activeCategory !== "all" ? `&category=${encodeURIComponent(activeCategory)}` : "");
  const uncheckedWithSite = useMemo(
    () => categoryBusinesses.filter((b) => b.website && !b.website_checked_at).length,
    [categoryBusinesses]
  );
  const activeCategoryLabel = activeCategory === "all" ? "" : formatStatus(activeCategory);
  const distanceOriginLabel = lastJob?.search_distance_origin || null;

  return (
    <div className="shell">
      <div className="aurora-bg" aria-hidden="true">
        <div className="aurora-layer aurora-layer-1" />
        <div className="aurora-layer aurora-layer-2" />
        <div className="aurora-layer aurora-layer-3" />
        <div className="aurora-beam" />
        <div className="aurora-grid" />
      </div>

      <header className="topbar">
        <a
          href="#dashboard"
          className="topbar-brand"
          onClick={(e) => {
            e.preventDefault();
            setView("dashboard");
          }}
        >
          LeadAtlas
        </a>

        <nav className="topbar-nav" aria-label="Primary">
          <button
            type="button"
            className={`nav-link${view === "dashboard" ? " active" : ""}`}
            onClick={() => setView("dashboard")}
          >
            Dashboard
          </button>
          <button
            type="button"
            className={`nav-link${view === "map" ? " active" : ""}`}
            onMouseEnter={prefetchGlobeMap}
            onFocus={prefetchGlobeMap}
            onPointerDown={prefetchGlobeMap}
            onClick={() => setView("map")}
          >
            Map
          </button>
        </nav>

        <div className="topbar-actions">
          <a className="button" href={exportUrl}>
            Export CSV
          </a>
        </div>
      </header>

      {view === "map" ? (
        <Suspense
          fallback={
            <div className="atlas-skeleton" aria-label="Loading map">
              <div className="atlas-skeleton-bar" />
              <div className="atlas-skeleton-body">
                <div className="atlas-skeleton-side" />
                <div className="atlas-skeleton-stage">
                  <div className="atlas-skeleton-orb" />
                  <span>Loading globe…</span>
                </div>
              </div>
            </div>
          }
        >
          <GlobeMapView
            businesses={categoryBusinesses}
            lastJob={lastJob}
            activeCategoryLabel={activeCategoryLabel}
          />
        </Suspense>
      ) : (
        <main className="app">
          <section className="hero-heading">
            <div>
              <h1>Business Discovery &amp; Opportunity Scoring</h1>
              <p className="hero-sub">
                Discover real OpenStreetMap records, check live websites for public phone numbers, and jump into the 3D globe view.
              </p>
            </div>
            {lastJob?.search_area_label && (
              <div className="hero-meta">
                <span>{lastJob.search_area_label}</span>
              </div>
            )}
          </section>

          <section className="stats" aria-label="Summary statistics">
            {STAT_LABELS.map(([key, label]) => (
              <div className="card" key={key}>
                <span className="value">{displayedStats ? displayedStats[key] : "—"}</span>
                <span className="label">{label}</span>
              </div>
            ))}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Run discovery</h2>
              {lastJob?.search_area_label && (
                <span className="panel-meta">
                  Last area: {lastJob.search_area_label}
                </span>
              )}
            </div>
            <form onSubmit={runJob} className="job-form">
              <select
                aria-label="Business category"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                <option value="all">All businesses</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
              <div className="area-autocomplete" ref={areaWrapRef}>
                <input
                  type="text"
                  aria-label="City, state, or country"
                  aria-autocomplete="list"
                  aria-expanded={showSuggestions && suggestions.length > 0}
                  autoComplete="off"
                  placeholder="City, state, or country (e.g. Miami, Texas, Tokyo)"
                  value={form.area_name}
                  onFocus={() => setShowSuggestions(true)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowSuggestions(false);
                  }}
                  onChange={(e) => {
                    setForm({ ...form, area_name: e.target.value });
                    setShowSuggestions(true);
                  }}
                  required
                  minLength={2}
                />
                {showSuggestions && suggestions.length > 0 && (
                  <ul className="area-suggestions" role="listbox" aria-label="Matching locations">
                    {suggestions.map((s) => (
                      <li key={s.label} role="option" aria-selected={false}>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setForm((prev) => ({ ...prev, area_name: s.label }));
                            setShowSuggestions(false);
                            runAreaJob(s.label);
                          }}
                        >
                          <span className="area-sug-name">{s.label}</span>
                          {s.type && <span className="area-sug-type">{formatStatus(s.type)}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <label className="limit-field" title="Maximum number of businesses to fetch per run (1–1000)">
                <span>Max results</span>
                <input
                  type="number"
                  aria-label="Maximum results"
                  min="1"
                  max="1000"
                  value={form.limit}
                  onChange={(e) => setForm({ ...form, limit: e.target.value })}
                />
              </label>
              <button type="submit" disabled={runningJob}>
                {runningJob ? "Searching…" : "Run job"}
              </button>
            </form>
            <div className="quick-places" aria-label="Explore global places">
              <span className="quick-places-label">Explore places</span>
              <button
                type="button"
                className="quick-place-btn quick-place-sweep"
                disabled={runningJob}
                onClick={runGlobalSweep}
              >
                Global sweep
              </button>
              {QUICK_PLACES.map((place) => (
                <button
                  key={place}
                  type="button"
                  className="quick-place-btn"
                  disabled={runningJob}
                  onClick={() => runQuickPlace(place)}
                >
                  {place}
                </button>
              ))}
            </div>
            {message && <p className="status">{message}</p>}
            {error && <p className="error">{error}</p>}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>
                Businesses{" "}
                {filteredBusinesses.length > 0 && (
                  <span className="panel-meta">({filteredBusinesses.length})</span>
                )}
              </h2>
              <div className="toolbar">
                <input
                  type="search"
                  className="filter-input"
                  placeholder="Filter name, city, phone…"
                  value={searchFilter}
                  onChange={(e) => {
                    setSearchFilter(e.target.value);
                    setVisibleCount(PAGE_SIZE);
                  }}
                />
                {uncheckedWithSite > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={verifyingBatch}
                    onClick={verifyBatch}
                  >
                    {verifyingBatch ? "Checking…" : `Verify websites (${Math.min(15, uncheckedWithSite)})`}
                  </button>
                )}
                <button
                  type="button"
                  className="secondary"
                  onMouseEnter={prefetchGlobeMap}
                  onFocus={prefetchGlobeMap}
                  onPointerDown={prefetchGlobeMap}
                  onClick={() => setView("map")}
                >
                  Open map
                </button>
              </div>
            </div>

            {(lastJob?.id || categoryCounts.length > 0) && (
              <div className="category-tabs" role="tablist" aria-label="Filter by run and category">
                {lastJob?.id && (
                  <>
                    <button
                      type="button"
                      className={`cat-tab${runScope === "current" ? " active" : ""}`}
                      onClick={() => {
                        setRunScope("current");
                        setActiveCategory("all");
                        setVisibleCount(PAGE_SIZE);
                      }}
                    >
                      Latest run
                    </button>
                    <button
                      type="button"
                      className={`cat-tab${runScope === "all" ? " active" : ""}`}
                      onClick={() => {
                        setRunScope("all");
                        setActiveCategory("all");
                        setVisibleCount(PAGE_SIZE);
                      }}
                    >
                      All runs
                    </button>
                    {categoryCounts.length > 1 && <span className="tab-divider" aria-hidden="true" />}
                  </>
                )}
                {categoryCounts.length > 1 && (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeCategory === "all"}
                      className={`cat-tab${activeCategory === "all" ? " active" : ""}`}
                      onClick={() => {
                        setActiveCategory("all");
                        setVisibleCount(PAGE_SIZE);
                      }}
                    >
                      All ({businesses.length})
                    </button>
                    {categoryCounts.map(([cat, count]) => (
                      <button
                        key={cat}
                        type="button"
                        role="tab"
                        aria-selected={activeCategory === cat}
                        className={`cat-tab${activeCategory === cat ? " active" : ""}`}
                        onClick={() => {
                          setActiveCategory(cat);
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {formatStatus(cat)} ({count})
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}

            {filteredBusinesses.length === 0 ? (
              <p className="empty">
                {businesses.length === 0
                  ? "No businesses yet. Run a discovery job above to fetch real records."
                  : activeCategory !== "all" && categoryBusinesses.length === 0
                  ? `No businesses found under ${formatStatus(activeCategory)} yet.`
                  : "No businesses match that filter."}
              </p>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="biz-table">
                    <thead>
                      <tr>
                        <th>Business</th>
                        <th>City</th>
                        <th className="num">
                          {distanceOriginLabel ? `Mi (${distanceOriginLabel})` : "From center"}
                        </th>
                        <th>Phone numbers</th>
                        <th>Website</th>
                        <th>Activity</th>
                        <th className="num">Score</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedBusinesses.map((b) => {
                        const phones = displayPhones(b);
                        return (
                          <tr key={b.id}>
                            <td data-label="Business">
                              <div className="biz-name">{b.name}</div>
                              <div className="biz-sub">
                                {formatStatus(b.category)}
                                {b.address ? ` · ${b.address}` : ""}
                              </div>
                              {b.website && (
                                <a
                                  className="biz-link"
                                  href={b.website.includes("://") ? b.website : `https://${b.website}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {b.website.replace(/^https?:\/\/(www\.)?/, "").slice(0, 44)}
                                </a>
                              )}
                            </td>
                            <td data-label="City">
                              {b.city || "—"}
                              {b.region && b.city !== b.region ? (
                                <div className="biz-sub">{b.region}</div>
                              ) : null}
                            </td>
                            <td
                              className="num"
                              data-label={
                                b.search_distance_origin
                                  ? `From ${b.search_distance_origin}`
                                  : "From center"
                              }
                            >
                              {b.distance_miles != null && b.search_distance_origin
                                ? `${b.distance_miles} mi`
                                : "—"}
                            </td>
                            <td data-label="Phone">
                              {phones.length === 0 ? (
                                <span className="status-muted">—</span>
                              ) : (
                                <div className="phone-list">
                                  {phones.map((num) => (
                                    <a key={num} href={`tel:${num}`}>
                                      {num}
                                    </a>
                                  ))}
                                  {Array.isArray(b.phone_sources) && b.phone_sources.length > 0 && (
                                    <span className="phone-src">
                                      Source: {b.phone_sources.join(", ")}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td data-label="Website">
                              <span className={websiteTone(b.website_status)}>
                                {formatStatus(b.website_status)}
                              </span>
                              {b.website_reason && b.website_checked_at && (
                                <div className="biz-sub">{b.website_reason}</div>
                              )}
                            </td>
                            <td data-label="Activity">
                              <span className={activityTone(b.activity_status)}>
                                {formatStatus(b.activity_status)}
                              </span>
                            </td>
                            <td className="num score-cell" data-label="Score">
                              {b.opportunity_score ?? "—"}
                            </td>
                            <td data-label="Action">
                              <div className="row-actions">
                                {b.website ? (
                                  <button
                                    type="button"
                                    className="link"
                                    disabled={verifyingId === b.id}
                                    onClick={() => verifyOne(b.id)}
                                  >
                                    {verifyingId === b.id
                                      ? "Checking…"
                                      : b.website_checked_at
                                      ? "Re-check"
                                      : "Verify website"}
                                  </button>
                                ) : (
                                  <span className="status-muted">No site</span>
                                )}
                                {verifyFeedback[b.id] && (
                                  <span className={`biz-sub ${verifyFeedback[b.id].tone}`}>
                                    {verifyFeedback[b.id].text}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredBusinesses.length > visibleCount && (
                  <div className="show-more">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                    >
                      Show more ({filteredBusinesses.length - visibleCount} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
