// Google PageSpeed Insights performance check.
// Optional: runs only when PAGESPEED_ENABLED=true. Failures never break verification.

import { settings } from "./config.js";

export const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

export async function measurePerformance(url, strategy = "mobile", fetchImpl = fetch) {
  if (!settings.pagespeedEnabled) {
    return { score: null, error: "PageSpeed checks are disabled" };
  }
  if (strategy !== "mobile" && strategy !== "desktop") {
    throw new Error("strategy must be 'mobile' or 'desktop'");
  }

  const params = new URLSearchParams({
    url,
    strategy,
    category: "performance",
  });
  if (settings.pagespeedApiKey) {
    params.set("key", settings.pagespeedApiKey);
  }

  let response;
  try {
    response = await fetchImpl(`${PSI_ENDPOINT}?${params.toString()}`, {
      signal: AbortSignal.timeout((settings.httpTimeoutSeconds + 30) * 1000),
    });
  } catch (err) {
    return { score: null, error: `PageSpeed request failed: ${err.message || err}`.slice(0, 300) };
  }

  if (!response.ok) {
    return { score: null, error: `PageSpeed returned HTTP ${response.status}` };
  }

  try {
    const data = await response.json();
    const raw = data?.lighthouseResult?.categories?.performance?.score;
    if (raw === null || raw === undefined) {
      return { score: null, error: "PageSpeed could not score this page" };
    }
    return { score: Math.round(Number(raw) * 100), error: null };
  } catch {
    return { score: null, error: "PageSpeed response had no performance score" };
  }
}
