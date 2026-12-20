// Exports. A source-data field is included only if every exported record's source licenses it.

import { REGISTRY } from "./sources/base.js";

export const DEFAULT_FIELDS = [
  "name",
  "category",
  "country",
  "region",
  "city",
  "address",
  "phone",
  "email",
  "website",
  "latitude",
  "longitude",
  "distance_miles",
  "source",
  "source_id",
  "activity_status",
  "activity_confidence",
  "website_status",
  "opportunity_score",
  "lead_status",
  "source_retrieved_at",
];

export const SOURCE_DATA_FIELDS = new Set([
  "name",
  "address",
  "city",
  "region",
  "country",
  "phone",
  "email",
  "website",
  "latitude",
  "longitude",
]);

function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportBusinesses(rows, fmt, fields = null) {
  const requested = [...(fields || DEFAULT_FIELDS)];
  const permitted = new Set(requested);
  const attributions = new Set();

  const sources = new Set(rows.map((r) => r.source));
  for (const source of sources) {
    const adapter = REGISTRY.get(source);
    const allowed = adapter ? adapter.exportFields : new Set();
    for (const f of SOURCE_DATA_FIELDS) {
      if (requested.includes(f) && !allowed.has(f)) {
        permitted.delete(f);
      }
    }
    if (adapter?.attribution) {
      attributions.add(adapter.attribution);
    }
  }

  const columns = requested.filter((f) => permitted.has(f));
  const records = rows.map((row) => {
    const rec = {};
    for (const c of columns) {
      rec[c] = row[c] ?? null;
    }
    return rec;
  });

  const sortedAttributions = [...attributions].sort();

  if (fmt === "json") {
    const body = JSON.stringify(
      { attribution: sortedAttributions, fields: columns, records },
      null,
      2
    );
    return { mediaType: "application/json", body };
  }

  if (fmt === "csv") {
    const lines = [];
    for (const attr of sortedAttributions) {
      lines.push(`# Attribution: ${attr}`);
    }
    lines.push(columns.map(escapeCsvCell).join(","));
    for (const rec of records) {
      lines.push(columns.map((c) => escapeCsvCell(rec[c])).join(","));
    }
    return { mediaType: "text/csv; charset=utf-8", body: `${lines.join("\n")}\n` };
  }

  throw new Error(`Unsupported export format: ${fmt}`);
}
