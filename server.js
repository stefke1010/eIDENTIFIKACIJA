import "dotenv/config";
import express from "express";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createClient } from "@tursodatabase/serverless/compat";

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

let dbClient;
let schemaInitialization;

function getDatabaseClient() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    const error = new Error("Turso environment variables are not configured.");
    error.code = "TURSO_CONFIG_MISSING";
    throw error;
  }

  if (!dbClient) dbClient = createClient({ url, authToken });
  return dbClient;
}

async function initializeDatabase() {
  if (!schemaInitialization) {
    schemaInitialization = (async () => {
      const db = getDatabaseClient();
      const schemaPath = fileURLToPath(new URL("./database/schema.sql", import.meta.url));
      const schema = await readFile(schemaPath, "utf8");

      // The schema contains standalone SQL statements without embedded semicolons.
      const statements = schema
        .split(";")
        .map(statement => statement.trim())
        .filter(Boolean);

      for (const statement of statements) {
        await db.execute(statement);
      }
    })().catch(error => {
      schemaInitialization = undefined;
      throw error;
    });
  }

  return schemaInitialization;
}

app.get("/api/health", async (_req, res) => {
  try {
    const db = getDatabaseClient();
    await db.execute("SELECT 1");
    await initializeDatabase();
    return res.status(200).json({ ok: true, service: "eIDENTIFIKACIJA", database: "connected" });
  } catch (error) {
    const missingConfig = error?.code === "TURSO_CONFIG_MISSING";
    console.error("Health check failed:", error?.message);
    return res.status(503).json({
      ok: false,
      service: "eIDENTIFIKACIJA",
      database: missingConfig ? "not_configured" : "unavailable"
    });
  }
});

const pages = new Map([
  ["/", "index.html"],
  ["/login", "login/index.html"],
  ["/login/", "login/index.html"],
  ["/kako.da.koristim.aplikaciju", "kako.da.koristim.aplikaciju/index.html"],
  ["/kako.da.koristim.aplikaciju/", "kako.da.koristim.aplikaciju/index.html"],
  ["/kako.da.se.prijavim", "kako.da.se.prijavim/index.html"],
  ["/kako.da.se.prijavim/", "kako.da.se.prijavim/index.html"],
  ["/kako.da.se.registrujem", "kako.da.se.registrujem/index.html"],
  ["/kako.da.se.registrujem/", "kako.da.se.registrujem/index.html"]
]);

for (const [route, filePath] of pages) {
  app.get(route, (_req, res, next) => {
    res.sendFile(filePath, { root: process.cwd() }, error => {
      if (error) next(error);
    });
  });
}

app.use("/api", (_req, res) => res.status(404).json({ ok: false, error: "API ruta nije pronađena." }));
app.use((_req, res) => res.status(404).send("Stranica nije pronađena."));
app.use((error, _req, res, _next) => {
  console.error("Request error:", error?.message);
  if (!res.headersSent) res.status(500).json({ ok: false, error: "Došlo je do greške na serveru." });
});

const server = app.listen(PORT, "0.0.0.0", () => console.log(`eIDENTIFIKACIJA server sluša na portu ${PORT}`));

async function shutdown() {
  server.close(async () => {
    if (dbClient && typeof dbClient.close === "function") await dbClient.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
