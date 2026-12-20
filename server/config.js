import fs from "node:fs";
import path from "node:path";

// Load .env if present (Node 22 native API) without failing if missing.
try {
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
} catch {
  // Ignore missing or unreadable .env files
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === "") return fallback;
  return ["true", "1", "yes", "on"].includes(String(value).trim().toLowerCase());
}

export const settings = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || "memory://leadatlas",
  overpassUrl: process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter",
  httpTimeoutSeconds: Number(process.env.HTTP_TIMEOUT_SECONDS || 10),
  contactEmail: process.env.CONTACT_EMAIL || "",
  corsOrigins: process.env.CORS_ORIGINS || "http://localhost:5173,http://localhost:3000",
  pagespeedEnabled: parseBool(process.env.PAGESPEED_ENABLED, false),
  pagespeedApiKey: process.env.PAGESPEED_API_KEY || "",
  get userAgent() {
    const contact = this.contactEmail && !this.contactEmail.startsWith("set-")
      ? this.contactEmail
      : "https://github.com/Zayaiken21/leadatlas";
    return `LeadAtlas/0.1 (+${contact})`;
  },
};
