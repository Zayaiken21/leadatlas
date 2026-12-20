import { useCallback, useEffect, useState } from "react";

const DEFAULT_API = import.meta.env.VITE_API_URL || (typeof window !== "undefined" ? window.location.origin : "");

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
  ["awaiting_verification", "Awaiting verification"],
];

const API_STORAGE_KEY = "leadatlas_api_url";

export default function App() {
  const [apiBase, setApiBase] = useState(() => localStorage.getItem(API_STORAGE_KEY) || DEFAULT_API);
  const [apiDraft, setApiDraft] = useState(apiBase);
  const [stats, setStats] = useState(null);
  const [businesses, setBusinesses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ category: "", area_name: "", limit: 50 });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [s, list, cats] = await Promise.all([
        api(apiBase, "/api/stats"),
        api(apiBase, "/api/businesses?limit=100"),
        api(apiBase, "/api/categories"),
      ]);
      setStats(s);
      setBusinesses(list.items);
      const flat = Object.values(cats).flat();
      setCategories(flat);
      setForm((f) => (f.category ? f : { ...f, category: flat[0] || "" }));
    } catch (err) {
      setStats(null);
      setBusinesses([]);
      setError(`Cannot reach the API at ${apiBase}. ${err.message}`);
    }
  }, [apiBase]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  function saveApi(event) {
    event.preventDefault();
    const cleaned = apiDraft.trim().replace(/\/+$/, "") || DEFAULT_API;
    localStorage.setItem(API_STORAGE_KEY, cleaned);
    setApiBase(cleaned);
    setApiDraft(cleaned);
  }

  function resetApi() {
    localStorage.removeItem(API_STORAGE_KEY);
    setApiBase(DEFAULT_API);
    setApiDraft(DEFAULT_API);
  }

  async function runJob(event) {
    event.preventDefault();
    setError("");
    setMessage("Running discovery…");
    try {
      const job = await api(apiBase, "/api/discovery/jobs", {
        method: "POST",
        body: JSON.stringify({ ...form, limit: Number(form.limit) }),
      });
      setMessage(
        `Job ${job.status}: fetched ${job.fetched_count}, inserted ${job.inserted_count}, duplicates ${job.duplicate_count}` +
          (job.error_message ? ` — ${job.error_message}` : "")
      );
      refresh();
    } catch (err) {
      setMessage("");
      setError(err.message);
    }
  }

  async function verify(id) {
    setError("");
    try {
      await api(apiBase, `/api/businesses/${id}/verify-website`, { method: "POST" });
      refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <main className="app">
      <header>
        <h1>LeadAtlas</h1>
        <a className="button" href={`${apiBase}/api/export?format=csv`}>Export CSV</a>
      </header>

      <section className="panel">
        <h2>Backend connection</h2>
        <form onSubmit={saveApi} className="api-form">
          <input
            value={apiDraft}
            onChange={(e) => setApiDraft(e.target.value)}
            placeholder="https://your-api.onrender.com"
          />
          <button type="submit">Save</button>
          <button type="button" onClick={resetApi}>Use built-in</button>
        </form>
        <p className="hint">Currently using {apiBase}. Stored in this browser only.</p>
        {error && <p className="error">{error}</p>}
      </section>

      <section className="stats">
        {STAT_LABELS.map(([key, label]) => (
          <div className="card" key={key}>
            <span className="value">{stats ? stats[key] : "—"}</span>
            <span className="label">{label}</span>
          </div>
        ))}
      </section>

      <section className="panel">
        <h2>Run discovery</h2>
        <form onSubmit={runJob} className="job-form">
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {categories.map((c) => (
              <option key={c} value={c}>{c.replaceAll("_", " ")}</option>
            ))}
          </select>
          <input
            placeholder="Area name, e.g. Toronto"
            value={form.area_name}
            onChange={(e) => setForm({ ...form, area_name: e.target.value })}
            required
            minLength={2}
          />
          <input
            type="number"
            min="1"
            max="500"
            value={form.limit}
            onChange={(e) => setForm({ ...form, limit: e.target.value })}
          />
          <button type="submit">Run job</button>
        </form>
        {message && <p className="status">{message}</p>}
      </section>

      <section className="panel">
        <h2>Businesses</h2>
        {businesses.length === 0 ? (
          <p className="empty">No businesses yet. Run a discovery job to populate the database.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Category</th><th>City</th><th>Website</th>
                <th>Activity</th><th>Score</th><th>Lead</th><th></th>
              </tr>
            </thead>
            <tbody>
              {businesses.map((b) => (
                <tr key={b.id}>
                  <td>{b.name}</td>
                  <td>{b.category.replaceAll("_", " ")}</td>
                  <td>{b.city || "—"}</td>
                  <td>{b.website_status}</td>
                  <td>{b.activity_status}</td>
                  <td>{b.opportunity_score ?? "—"}</td>
                  <td>{b.lead_status}</td>
                  <td>
                    <button className="link" onClick={() => verify(b.id)}>Verify website</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
