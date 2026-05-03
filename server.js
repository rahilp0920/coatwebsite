// Coat — local dev server.
// Zero-dependency Node server that serves the static site and a /api/waitlist
// endpoint backed by a JSON file. Designed to replace `vercel dev` so the
// project boots cleanly on localhost without the recursive-dev error.
//
// In production (Vercel), the serverless function in api/waitlist.js takes
// over and stores signups in Postgres instead.

import { createServer } from "node:http";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const ROOT = resolve(fileURLToPath(new URL("./", import.meta.url)));
const DATA_DIR = join(ROOT, "data");
const DB_FILE = join(DATA_DIR, "waitlist.json");
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const ADMIN_KEY = process.env.ADMIN_KEY || "coat-admin";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function ensureDb() {
  if (!existsSync(DATA_DIR)) {
    await mkdir(DATA_DIR, { recursive: true });
  }
  if (!existsSync(DB_FILE)) {
    await writeFile(
      DB_FILE,
      JSON.stringify({ entries: [] }, null, 2),
      "utf8",
    );
  }
}

async function readDb() {
  await ensureDb();
  const raw = await readFile(DB_FILE, "utf8");
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.entries)) parsed.entries = [];
    return parsed;
  } catch {
    return { entries: [] };
  }
}

async function writeDb(db) {
  await ensureDb();
  await writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function clean(value, max) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function send(res, status, body, headers = {}) {
  const payload =
    typeof body === "string" || Buffer.isBuffer(body)
      ? body
      : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => {
      chunks.push(chunk);
      // Cap at 64KB to prevent abuse
      if (chunks.reduce((n, c) => n + c.length, 0) > 64 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleWaitlistPost(req, res) {
  let raw;
  try {
    raw = await readBody(req);
  } catch {
    return send(res, 413, { error: "Payload too large." });
  }

  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    return send(res, 400, { error: "Invalid JSON body." });
  }

  const email = clean(data.email, 254).toLowerCase();
  const company = clean(data.company, 120);
  const erp = clean(data.erp, 80);
  const workflow = clean(data.workflow, 600);
  const source = clean(req.headers.referer || "localhost", 300);

  if (!EMAIL_PATTERN.test(email)) {
    return send(res, 400, { error: "Enter a valid work email." });
  }
  if (!company || !erp) {
    return send(res, 400, {
      error: "Company and ERP system are required.",
    });
  }

  const db = await readDb();
  const existing = db.entries.findIndex((e) => e.email === email);
  const record = {
    id: existing >= 0 ? db.entries[existing].id : randomUUID(),
    email,
    company,
    erp,
    workflow,
    source,
    created_at:
      existing >= 0
        ? db.entries[existing].created_at
        : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existing >= 0) {
    db.entries[existing] = record;
  } else {
    db.entries.push(record);
  }

  await writeDb(db);

  // Mirror so the dev console can see new signups instantly.
  console.log(
    `[waitlist] ${existing >= 0 ? "updated" : "added"} ${email} (${company}) — ${erp}`,
  );

  return send(res, 200, {
    message: "You're on the list. We'll reach out when your beta slot opens.",
    id: record.id,
  });
}

async function handleAdminGet(req, res, url) {
  const key = url.searchParams.get("key");
  if (key !== ADMIN_KEY) {
    return send(res, 401, { error: "Unauthorized." });
  }
  const db = await readDb();
  return send(res, 200, {
    count: db.entries.length,
    entries: db.entries
      .slice()
      .sort((a, b) => (a.created_at > b.created_at ? -1 : 1)),
  });
}

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";

  // Prevent path traversal
  const safe = normalize(pathname).replace(/^([\/\\])+/, "");
  const filePath = join(ROOT, safe);
  if (!filePath.startsWith(ROOT)) {
    return send(res, 403, { error: "Forbidden" });
  }

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) {
      return send(res, 403, { error: "Forbidden" });
    }
  } catch {
    // Fallback to index.html for unknown routes (SPA-like)
    if (!extname(filePath)) {
      try {
        const html = await readFile(join(ROOT, "index.html"));
        return send(res, 200, html, {
          "Content-Type": "text/html; charset=utf-8",
        });
      } catch {}
    }
    return send(res, 404, { error: "Not found" });
  }

  const data = await readFile(filePath);
  const ext = extname(filePath).toLowerCase();
  return send(res, 200, data, {
    "Content-Type": MIME[ext] || "application/octet-stream",
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);

  // Health check
  if (url.pathname === "/api/health") {
    return send(res, 200, { ok: true });
  }

  // Waitlist endpoint
  if (url.pathname === "/api/waitlist") {
    if (req.method === "POST") return handleWaitlistPost(req, res);
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Method not allowed." });
  }

  // Admin viewer
  if (url.pathname === "/api/admin/waitlist") {
    if (req.method === "GET") return handleAdminGet(req, res, url);
    res.setHeader("Allow", "GET");
    return send(res, 405, { error: "Method not allowed." });
  }

  // Static files
  if (req.method === "GET" || req.method === "HEAD") {
    return serveStatic(req, res, url);
  }

  res.setHeader("Allow", "GET, POST");
  return send(res, 405, { error: "Method not allowed." });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  ◢ Coat dev server`);
  console.log(`  ─────────────────────────────────`);
  console.log(`  ▸ Local:    http://${HOST}:${PORT}`);
  console.log(`  ▸ Waitlist: POST http://${HOST}:${PORT}/api/waitlist`);
  console.log(
    `  ▸ Admin:    http://${HOST}:${PORT}/api/admin/waitlist?key=${ADMIN_KEY}`,
  );
  console.log(`  ▸ DB file:  ${DB_FILE}\n`);
});
