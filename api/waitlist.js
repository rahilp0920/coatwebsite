import { neon } from "@neondatabase/serverless";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value, maxLength) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, maxLength);
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed." });
  }

  if (!process.env.POSTGRES_URL) {
    return response.status(500).json({
      error: "Database is not configured. Add POSTGRES_URL in Vercel.",
    });
  }

  const sql = neon(process.env.POSTGRES_URL);

  const email = clean(request.body?.email, 254).toLowerCase();
  const company = clean(request.body?.company, 120);
  const erp = clean(request.body?.erp, 80);
  const workflow = clean(request.body?.workflow, 600);
  const source = clean(request.headers.referer || "website", 300);

  if (!emailPattern.test(email)) {
    return response.status(400).json({ error: "Enter a valid work email." });
  }

  if (!company || !erp) {
    return response.status(400).json({ error: "Company and ERP system are required." });
  }

  await sql`
    CREATE TABLE IF NOT EXISTS coat_waitlist (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      company TEXT NOT NULL,
      erp TEXT NOT NULL,
      workflow TEXT,
      source TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  await sql`
    INSERT INTO coat_waitlist (email, company, erp, workflow, source)
    VALUES (${email}, ${company}, ${erp}, ${workflow}, ${source})
    ON CONFLICT (email)
    DO UPDATE SET
      company = EXCLUDED.company,
      erp = EXCLUDED.erp,
      workflow = EXCLUDED.workflow,
      source = EXCLUDED.source;
  `;

  return response.status(200).json({
    message: "You're on the list. We'll reach out when your beta slot opens.",
  });
}
