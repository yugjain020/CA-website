'use strict';

require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const store = require('./store');
const mailer = require('./mailer');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Hide Express fingerprint and trust reverse proxy (Cloudflare / Render / Nginx)
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ---------------------------------------------------------------------------
// SECURITY HEADERS (XSS, Clickjacking, MIME-Sniffing, CSP)
// ---------------------------------------------------------------------------
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false
  })
);

// Tight payload limits to mitigate memory-exhaustion DoS
app.use(express.json({ limit: '16kb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '16kb', parameterLimit: 20 }));

// Reject malformed JSON payloads cleanly without leaking stack traces
app.use((err, _req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'Malformed JSON payload.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Request payload too large.' });
  }
  next(err);
});

// ---------------------------------------------------------------------------
// RATE LIMITING (DoS & Brute-Force Protection)
// ---------------------------------------------------------------------------
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many requests. Please slow down and try again shortly.' }
});

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many submissions from this IP. Please try again after 15 minutes.' }
});

const adminAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many failed authentication attempts. Locked for 15 minutes.' }
});

app.use('/api/', apiLimiter);

// ---------------------------------------------------------------------------
// INPUT SANITIZATION, CSRF/ORIGIN CHECK & CONSTANT-TIME AUTH
// ---------------------------------------------------------------------------
function cleanText(val, maxLen) {
  // Strip null bytes and ASCII control characters (except newline/tab)
  return String(val == null ? '' : val)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isValidEmail(val) {
  return val.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
}

function isValidIndianPhone(val) {
  const digits = val.replace(/[\s\-+]/g, '').replace(/^91/, '');
  return /^[6-9]\d{9}$/.test(digits);
}

function isValidRefId(val) {
  return /^SA-(INQ|ART)-\d{6}$/.test(val);
}

function generateRef(prefix) {
  const num = crypto.randomInt(100000, 999999);
  return `${prefix}-${num}`;
}

function verifySameOrigin(req, res, next) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' });
      }
    } catch (_e) {
      return res.status(403).json({ ok: false, error: 'Invalid Origin header.' });
    }
  }
  next();
}

function requireJsonContentType(req, res, next) {
  if (!req.is('application/json')) {
    return res.status(415).json({ ok: false, error: 'Content-Type must be application/json.' });
  }
  next();
}

function safeEqualSecret(a, b) {
  // Hash both values to fixed 32-byte digests so even length is not leaked via timing
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireAdminAuth(req, res, next) {
  const configuredKey = (process.env.ADMIN_API_KEY || '').trim();
  if (!configuredKey) {
    return res.status(503).json({ ok: false, error: 'ADMIN_API_KEY is not configured on the server.' });
  }
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !safeEqualSecret(token, configuredKey)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized.' });
  }
  next();
}

// CSV exporter with Excel Formula Injection neutralization (=, +, -, @, tab, CR)
function toCsv(rows, columns) {
  const esc = v => {
    let str = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return '"' + str.replace(/"/g, '""') + '"';
  };
  const header = columns.map(esc).join(',');
  const body = rows.map(r => columns.map(c => esc(r[c])).join(',')).join('\n');
  return header + '\n' + body;
}

// ---------------------------------------------------------------------------
// PUBLIC API ROUTES
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'sharma-associates-ca',
    database: store.isPostgresEnabled() ? 'postgresql' : 'json-file',
    smtpConfigured: mailer.isSmtpConfigured(),
    timestamp: new Date().toISOString()
  });
});

app.post('/api/inquiries', verifySameOrigin, requireJsonContentType, submitLimiter, async (req, res) => {
  try {
    if (req.body.website) {
      return res.status(200).json({ ok: true, refId: generateRef('INQ') });
    }

    const name = cleanText(req.body.name, 120);
    const org = cleanText(req.body.org, 160);
    const email = cleanText(req.body.email, 160);
    const phone = cleanText(req.body.phone, 24);
    const topic = cleanText(req.body.topic, 120);
    const message = cleanText(req.body.message, 2500);

    if (name.length < 2) return res.status(400).json({ ok: false, error: 'Please enter your full name.' });
    if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    if (!isValidIndianPhone(phone)) return res.status(400).json({ ok: false, error: 'Please enter a valid 10-digit Indian mobile number.' });
    if (!topic) return res.status(400).json({ ok: false, error: 'Please select a practice area.' });
    if (message.length < 15) return res.status(400).json({ ok: false, error: 'Please provide at least 15 characters in your inquiry.' });

    const record = {
      refId: generateRef('INQ'),
      name,
      org,
      email,
      phone,
      topic,
      message,
      status: 'new',
      createdAt: new Date().toISOString()
    };

    await store.addInquiry(record);

    mailer.sendInquiryNotification(record).catch(mailErr => {
      console.error('[Inquiry Email Error]', mailErr.message);
    });

    return res.status(201).json({ ok: true, refId: record.refId });
  } catch (err) {
    console.error('[POST /api/inquiries]', err.message);
    return res.status(500).json({ ok: false, error: 'Unable to record inquiry right now. Please try again.' });
  }
});

app.post('/api/applications', verifySameOrigin, requireJsonContentType, submitLimiter, async (req, res) => {
  try {
    if (req.body.website) {
      return res.status(200).json({ ok: true, refId: generateRef('ART') });
    }

    const name = cleanText(req.body.name, 120);
    const role = cleanText(req.body.role, 120);
    const email = cleanText(req.body.email, 160);
    const phone = cleanText(req.body.phone, 24);
    const icai = cleanText(req.body.icai, 40);
    const qualification = cleanText(req.body.qualification, 160);
    const note = cleanText(req.body.note, 2500);

    if (name.length < 2) return res.status(400).json({ ok: false, error: 'Please enter your full name.' });
    if (!role) return res.status(400).json({ ok: false, error: 'Please select a position.' });
    if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    if (!isValidIndianPhone(phone)) return res.status(400).json({ ok: false, error: 'Please enter a valid 10-digit Indian mobile number.' });
    if (!qualification) return res.status(400).json({ ok: false, error: 'Please select your qualification status.' });
    if (note.length < 20) return res.status(400).json({ ok: false, error: 'Please provide at least 20 characters in your summary.' });

    const record = {
      refId: generateRef('SA-ART'),
      name,
      role,
      email,
      phone,
      icai,
      qualification,
      note,
      status: 'new',
      createdAt: new Date().toISOString()
    };

    await store.addApplication(record);

    mailer.sendApplicationNotification(record).catch(mailErr => {
      console.error('[Application Email Error]', mailErr.message);
    });

    return res.status(201).json({ ok: true, refId: record.refId });
  } catch (err) {
    console.error('[POST /api/applications]', err.message);
    return res.status(500).json({ ok: false, error: 'Unable to record application right now. Please try again.' });
  }
});

// ---------------------------------------------------------------------------
// PARTNER ADMIN DESK API ROUTES (Rate-Limited + Constant-Time Bearer Auth)
// ---------------------------------------------------------------------------
app.get('/api/admin/submissions', adminAuthLimiter, requireAdminAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const data = await store.listAll();
    const format = cleanText(req.query.format, 10).toLowerCase();
    const type = cleanText(req.query.type || 'inquiries', 20).toLowerCase();

    if (format === 'csv') {
      if (type === 'applications') {
        const csv = toCsv(data.applications, ['refId', 'createdAt', 'status', 'name', 'role', 'email', 'phone', 'icai', 'qualification', 'note']);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="articleship-applications.csv"');
        return res.send(csv);
      }
      const csv = toCsv(data.inquiries, ['refId', 'createdAt', 'status', 'name', 'org', 'email', 'phone', 'topic', 'message']);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="consultation-inquiries.csv"');
      return res.send(csv);
    }

    return res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[GET /api/admin/submissions]', err.message);
    return res.status(500).json({ ok: false, error: 'Unable to fetch submissions.' });
  }
});

app.patch(
  '/api/admin/submissions/:type/:refId',
  verifySameOrigin,
  requireJsonContentType,
  adminAuthLimiter,
  requireAdminAuth,
  async (req, res) => {
    try {
      const type = cleanText(req.params.type, 20).toLowerCase();
      const refId = cleanText(req.params.refId, 32).toUpperCase();
      const status = cleanText(req.body.status, 30).toLowerCase();

      if (!isValidRefId(refId)) {
        return res.status(400).json({ ok: false, error: 'Invalid reference ID format.' });
      }

      const updated = await store.updateStatus(type, refId, status);
      if (!updated) {
        return res.status(404).json({ ok: false, error: 'Submission not found or invalid status.' });
      }
      return res.json({ ok: true, item: updated });
    } catch (err) {
      console.error('[PATCH /api/admin/submissions]', err.message);
      return res.status(500).json({ ok: false, error: 'Unable to update status.' });
    }
  }
);

// ---------------------------------------------------------------------------
// STATIC FRONTEND SERVING (CDN-Friendly Cache-Control)
// ---------------------------------------------------------------------------
app.use(
  express.static(PUBLIC_DIR, {
    maxAge: '1h',
    dotfiles: 'ignore',
    setHeaders(res, filePath) {
      if (filePath.endsWith('admin.html')) {
        res.setHeader('Cache-Control', 'no-store');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      }
    }
  })
);

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Final error handler (never leaks stack traces to clients)
app.use((err, _req, res, _next) => {
  console.error('[Unhandled Error]', err.message);
  res.status(500).json({ ok: false, error: 'Internal server error.' });
});

// ---------------------------------------------------------------------------
// START SERVER WITH SLOWLORIS DoS TIMEOUTS
// ---------------------------------------------------------------------------
store
  .initStore()
  .then(mode => {
    const adminKey = (process.env.ADMIN_API_KEY || '').trim();
    if (!adminKey || adminKey === 'change-this-to-a-strong-secret-key' || adminKey.length < 16) {
      console.warn('[SECURITY WARNING] Set a strong ADMIN_API_KEY (16+ chars) in .env before deploying.');
    }

    const server = app.listen(PORT, () => {
      console.log(
        `Sharma & Associates server running on http://localhost:${PORT} [DB: ${mode}, SMTP: ${mailer.isSmtpConfigured() ? 'configured' : 'not-configured'}]`
      );
    });

    // Mitigate Slowloris / slow-header & slow-body DoS attacks
    server.keepAliveTimeout = 5000;
    server.headersTimeout = 15000;
    server.requestTimeout = 20000;
  })
  .catch(err => {
    console.error('Failed to initialize datastore:', err);
    process.exit(1);
  });
