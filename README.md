# Coat — waitlist site

Dark, animated landing page for **Coat** with a real waitlist API and database.
Runs locally with zero external services. Ready to deploy to Vercel + a custom
domain when you're ready.

---

## Quick start (localhost)

```bash
npm install      # only needed once
npm run dev
```

Open **http://localhost:3000**.

That's it — no Vercel CLI, no `vercel dev` recursion, no Postgres setup
required. Signups land in `data/waitlist.json` on your machine.

### View collected signups

```
http://localhost:3000/api/admin/waitlist?key=coat-admin
```

Change the key with an env var:

```bash
ADMIN_KEY=mysecret npm run dev
```

### Custom port

```bash
PORT=4000 npm run dev
```

---

## Project layout

```
.
├── server.js              # Local dev server (zero-dep Node, replaces vercel dev)
├── index.html             # Landing page
├── styles.css             # Dark theme + animations
├── script.js              # Canvas mesh, parallax, form submit
├── api/
│   └── waitlist.js        # Vercel serverless fn (Postgres) — used in prod only
├── data/
│   └── waitlist.json      # Local JSON DB (created on first signup, gitignored)
├── package.json
└── vercel.json            # Prod config — devCommand pinned to node server.js
```

---

## How the database works

| Mode | Engine | Storage |
| --- | --- | --- |
| **Local (`npm run dev`)** | `server.js` | `data/waitlist.json` |
| **Production (Vercel)** | `api/waitlist.js` | Neon Postgres |

Both endpoints expose the same shape: `POST /api/waitlist` with
`{ email, company, erp, workflow }`.

---

## Deploy to Vercel (with optional custom domain)

1. Push this folder to a Git repo (GitHub, GitLab, Bitbucket).
2. In the Vercel dashboard: **Add New → Project → Import** the repo.
3. Add a Postgres database from **Storage → Create → Neon**. Vercel will
   automatically inject `POSTGRES_URL` into your environment.
4. Click **Deploy**. The site goes live at `*.vercel.app`.
5. To attach a domain, open the project → **Settings → Domains** → add yours.
   Vercel will guide you through DNS (a single CNAME or A record) and issues
   the TLS cert automatically.

The `vercel.json` already pins `devCommand` to `node server.js`, which is what
fixes the original *"vercel dev must not recursively invoke itself"* error.

---

## Why the rewrite?

The old setup ran `vercel dev` for local development. Vercel's framework
detection saw `npm run dev` → `vercel dev` and tried to invoke itself,
producing the recursion error and a stream of `EACCES` failures while the CLI
tried to phone home.

`server.js` replaces it with ~250 lines of zero-dependency Node that:

- serves the static site,
- handles `POST /api/waitlist` with input validation + upsert,
- writes to a JSON file you can open in any editor,
- exposes `GET /api/admin/waitlist?key=…` so you can see signups.

The Vercel serverless function (`api/waitlist.js`) is untouched and kicks in
only on production deploys.
# coatwebsite
