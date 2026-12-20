// Business activity classification. Activity is kept separate from website quality.
// A missing or unreachable website is never treated as evidence of closure.

export const RECENT_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;

export const EVIDENCE_KINDS = new Set([
  "website_update",
  "public_announcement",
  "official_social",
  "registration",
  "posted_hours",
  "independent_source",
]);

export function classifyActivity({
  now,
  evidence = [],
  permanentlyClosed = false,
  temporarilyClosed = false,
  duplicateOf = null,
}) {
  if (duplicateOf) {
    return {
      status: "duplicate",
      confidence: 0.9,
      evidence_date: null,
      reason: `Matches existing record ${duplicateOf}`,
    };
  }
  if (permanentlyClosed) {
    return {
      status: "permanently_closed",
      confidence: 0.9,
      evidence_date: null,
      reason: "Official closure announcement recorded",
    };
  }
  if (temporarilyClosed) {
    return {
      status: "temporarily_closed",
      confidence: 0.85,
      evidence_date: null,
      reason: "Temporary closure recorded",
    };
  }

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const recent = evidence.filter((e) => {
    if (!e?.date) return false;
    const dMs = e.date instanceof Date ? e.date.getTime() : new Date(e.date).getTime();
    return nowMs - dMs <= RECENT_WINDOW_MS;
  });

  if (recent.length === 0) {
    return {
      status: "activity_uncertain",
      confidence: 0.2,
      evidence_date: null,
      reason:
        "No dated evidence in the last 12 months. A directory listing or an unreachable website is not evidence either way.",
    };
  }

  const sources = new Set(recent.map((e) => e.source));
  const latestMs = Math.max(...recent.map((e) => new Date(e.date).getTime()));
  const latest = new Date(latestMs).toISOString();

  if (sources.size >= 2) {
    const confidence = Math.min(0.95, 0.6 + 0.15 * sources.size);
    return {
      status: "verified_active",
      confidence,
      evidence_date: latest,
      reason: `${sources.size} independent sources show activity in the last 12 months`,
    };
  }

  return {
    status: "likely_active",
    confidence: 0.6,
    evidence_date: latest,
    reason: "One source shows activity in the last 12 months",
  };
}
