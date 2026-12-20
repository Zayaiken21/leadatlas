import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { settings } from "./server/config.js";
import apiRouter from "./server/router.js";
import { register } from "./server/sources/base.js";
import { OverpassAdapter } from "./server/sources/overpass.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === "production";

async function startServer() {
  const app = express();

  const allowedOrigins = settings.corsOrigins
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const reqOrigin = req.headers.origin;
    const host = req.headers.host;
    const isSameHost =
      reqOrigin &&
      host &&
      (reqOrigin === `http://${host}` || reqOrigin === `https://${host}`);
    const originAllowed =
      !reqOrigin || isSameHost || allowedOrigins.includes("*") || allowedOrigins.includes(reqOrigin);

    return cors({
      origin: originAllowed ? true : false,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })(req, res, next);
  });

  app.use(express.json({ limit: "2mb" }));

  // Register discovery adapters
  register(new OverpassAdapter());

  // API routes
  app.use("/api", apiRouter);

  const distDir = path.resolve(__dirname, "dist");

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, "vite.config.js"),
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res.send("LeadAtlas API is running. Run npm run build to serve the dashboard.");
    });
  }

  app.listen(settings.port, "0.0.0.0", () => {
    console.log(`LeadAtlas server listening on http://0.0.0.0:${settings.port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start LeadAtlas server:", err);
  process.exit(1);
});
