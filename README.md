# Sharma & Associates — Chartered Accountants (100% Free-Tier Full-Stack Package)

Production-ready, ICAI-compliant 7-page Chartered Accountant firm website connected to a Node.js + Express backend using **100% free-tier services**: **PostgreSQL** (Neon / Supabase free tier, with local JSON fallback), **Nodemailer SMTP** (Gmail App Password or Zoho Mail Free), **Cloudflare Free CDN** caching headers, spam rate-limiting, and a Partner Intake Desk (`/admin.html`).

## Free Stack Overview

- **Hosting:** Render Free Web Service (`render.yaml` included)
- **CDN & High Traffic:** Cloudflare Free Plan in front of the domain (serves static pages from edge servers)
- **Database:** Neon or Supabase Free PostgreSQL via `DATABASE_URL` (auto-creates tables; falls back to `data/submissions.json` locally)
- **Email:** Free Gmail App Password or Zoho Mail SMTP via `server/mailer.js` (dispatched asynchronously so forms respond instantly)

---

## 1. Local Setup (Windows PowerShell)

Requires **Node.js 18+** (`node -v`).

```powershell
cd sharma-associates-ca
npm install
Copy-Item .env.example .env
npm start
```

Open `http://localhost:3000` (Website), `http://localhost:3000/admin.html` (Partner Intake Desk), and `http://localhost:3000/api/health` (DB & SMTP status).

---

## 2. Free Production Hosting Setup

1. **Free Database:** Create a free PostgreSQL database on **Neon** (`neon.tech`) or **Supabase** (`supabase.com`) and paste the connection string into `DATABASE_URL`.
2. **Free Email (Gmail / Zoho SMTP):** Enable 2-Step Verification on the firm's Gmail account, create a 16-character **App Password**, and set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER`, and `SMTP_PASS`.
3. **Free Hosting + CDN:** Deploy on **Render** using `render.yaml`, then point the custom domain through **Cloudflare (Free)** to cache static traffic at the edge.
