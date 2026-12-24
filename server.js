import "dotenv/config";
import express from "express";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createClient } from "@tursodatabase/serverless/compat";

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "10kb" }));

let dbClient;
let schemaInitialization;

// Basic in-memory protection for the public administrator-request endpoint.
// This is an additional abuse barrier, not a replacement for authentication.
const requestAttempts = new Map();
const REQUEST_WINDOW_MS = 15 * 60 * 1000;
const REQUEST_LIMIT = 5;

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

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, maxLength) : "";
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function isRateLimited(key) {
  const now = Date.now();
  const current = requestAttempts.get(key);

  if (!current || now - current.startedAt >= REQUEST_WINDOW_MS) {
    requestAttempts.set(key, { startedAt: now, count: 1 });
    return false;
  }

  current.count += 1;
  return current.count > REQUEST_LIMIT;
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

// Public endpoint: submit a request to become an administrator.
// Approval and all privileged actions will require authenticated TOTP sessions.
app.post("/api/admin-requests", async (req, res) => {
  try {
    await initializeDatabase();

    const firstName = cleanText(req.body?.firstName, 80);
    const lastName = cleanText(req.body?.lastName, 80);
    const email = cleanText(req.body?.email, 254).toLowerCase();
    const message = cleanText(req.body?.message, 500);
    const ipKey = req.ip || "unknown";

    if (isRateLimited(ipKey)) {
      return res.status(429).json({
        ok: false,
        error: "Previše zahteva. Pokušajte ponovo kasnije."
      });
    }

    if (firstName.length < 2 || lastName.length < 2 || !isValidEmail(email)) {
      return res.status(400).json({
        ok: false,
        error: "Unesite ispravno ime, prezime i adresu e-pošte."
      });
    }

    const db = getDatabaseClient();
    const existing = await db.execute({
      sql: "SELECT id FROM admin_requests WHERE email = ? AND status = 'pending' LIMIT 1",
      args: [email]
    });

    if (existing.rows.length > 0) {
      return res.status(409).json({
        ok: false,
        error: "Zahtev sa ovom adresom e-pošte već čeka odobrenje."
      });
    }

    const id = randomUUID();
    const now = Math.floor(Date.now() / 1000);

    await db.execute({
      sql: `INSERT INTO admin_requests
        (id, first_name, last_name, email, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      args: [id, firstName, lastName, email, message || null, now]
    });

    return res.status(201).json({
      ok: true,
      message: "Zahtev je uspešno poslat i čeka odobrenje.",
      requestId: id
    });
  } catch (error) {
    if (String(error?.message || "").toLowerCase().includes("unique")) {
      return res.status(409).json({
        ok: false,
        error: "Zahtev sa ovom adresom e-pošte već čeka odobrenje."
      });
    }

    console.error("Administrator request failed:", error?.message);
    return res.status(500).json({
      ok: false,
      error: "Zahtev trenutno nije moguće poslati."
    });
  }
});

const pages = new Map([
  ["/", "index.html"],
  ["/login", "login/index.html"],
  ["/login/", "login/index.html"],
  ["/admin-zahtev", "admin-zahtev/index.html"],
  ["/admin-zahtev/", "admin-zahtev/index.html"],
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
