'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'submissions.json');
const EMPTY_DB = { inquiries: [], applications: [] };

const VALID_TYPES = ['inquiries', 'applications'];
const VALID_STATUSES = ['new', 'contacted', 'scheduled', 'archived'];

let pool = null;

function isPostgresEnabled() {
  return Boolean((process.env.DATABASE_URL || '').trim());
}

function getPool() {
  if (!pool) {
    const useSsl = String(process.env.DATABASE_SSL || 'true').toLowerCase() === 'true';
    pool = new Pool({
      connectionString: process.env.DATABASE_URL.trim(),
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: useSsl ? { rejectUnauthorized: false } : false
    });
  }
  return pool;
}

// ---------------------------------------------------------------------------
// INITIALIZATION
// ---------------------------------------------------------------------------

async function initStore() {
  if (isPostgresEnabled()) {
    const pg = getPool();
    await pg.query(`
      CREATE TABLE IF NOT EXISTS inquiries (
        id SERIAL PRIMARY KEY,
        ref_id VARCHAR(32) UNIQUE NOT NULL,
        name VARCHAR(120) NOT NULL,
        org VARCHAR(160) DEFAULT '',
        email VARCHAR(160) NOT NULL,
        phone VARCHAR(24) NOT NULL,
        topic VARCHAR(120) NOT NULL,
        message TEXT NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'new',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries (created_at DESC);

      CREATE TABLE IF NOT EXISTS applications (
        id SERIAL PRIMARY KEY,
        ref_id VARCHAR(32) UNIQUE NOT NULL,
        name VARCHAR(120) NOT NULL,
        role VARCHAR(120) NOT NULL,
        email VARCHAR(160) NOT NULL,
        phone VARCHAR(24) NOT NULL,
        icai VARCHAR(40) DEFAULT '',
        qualification VARCHAR(160) NOT NULL,
        note TEXT NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'new',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_applications_created_at ON applications (created_at DESC);
    `);
    return 'postgresql';
  }

  ensureJsonStore();
  return 'json-file';
}

// ---------------------------------------------------------------------------
// JSON FILE FALLBACK (Local Development)
// ---------------------------------------------------------------------------

function ensureJsonStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(EMPTY_DB, null, 2), 'utf8');
  }
}

function readJsonDb() {
  ensureJsonStore();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
      applications: Array.isArray(parsed.applications) ? parsed.applications : []
    };
  } catch (err) {
    return { inquiries: [], applications: [] };
  }
}

function writeJsonDbAtomic(db) {
  ensureJsonStore();
  const tmpFile = DB_FILE + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

// ---------------------------------------------------------------------------
// CRUD OPERATIONS
// ---------------------------------------------------------------------------

async function addInquiry(record) {
  if (isPostgresEnabled()) {
    const pg = getPool();
    await pg.query(
      `INSERT INTO inquiries (ref_id, name, org, email, phone, topic, message, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [record.refId, record.name, record.org, record.email, record.phone, record.topic, record.message, record.status, record.createdAt]
    );
    return record;
  }

  const db = readJsonDb();
  db.inquiries.unshift(record);
  writeJsonDbAtomic(db);
  return record;
}

async function addApplication(record) {
  if (isPostgresEnabled()) {
    const pg = getPool();
    await pg.query(
      `INSERT INTO applications (ref_id, name, role, email, phone, icai, qualification, note, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [record.refId, record.name, record.role, record.email, record.phone, record.icai, record.qualification, record.note, record.status, record.createdAt]
    );
    return record;
  }

  const db = readJsonDb();
  db.applications.unshift(record);
  writeJsonDbAtomic(db);
  return record;
}

async function listAll() {
  if (isPostgresEnabled()) {
    const pg = getPool();
    const [inqRes, appRes] = await Promise.all([
      pg.query(
        `SELECT ref_id AS "refId", name, org, email, phone, topic, message, status,
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM inquiries ORDER BY created_at DESC LIMIT 1000`
      ),
      pg.query(
        `SELECT ref_id AS "refId", name, role, email, phone, icai, qualification, note, status,
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM applications ORDER BY created_at DESC LIMIT 1000`
      )
    ]);
    return { inquiries: inqRes.rows, applications: appRes.rows };
  }

  return readJsonDb();
}

async function updateStatus(type, refId, status) {
  if (!VALID_TYPES.includes(type) || !VALID_STATUSES.includes(status)) {
    return null;
  }

  if (isPostgresEnabled()) {
    const pg = getPool();
    const table = type === 'inquiries' ? 'inquiries' : 'applications';
    const result = await pg.query(
      `UPDATE ${table}
       SET status = $1, updated_at = NOW()
       WHERE ref_id = $2
       RETURNING ref_id AS "refId", status, updated_at AS "updatedAt"`,
      [status, refId]
    );
    return result.rows[0] || null;
  }

  const db = readJsonDb();
  const target = db[type].find(item => item.refId === refId);
  if (!target) return null;
  target.status = status;
  target.updatedAt = new Date().toISOString();
  writeJsonDbAtomic(db);
  return target;
}

module.exports = {
  isPostgresEnabled,
  initStore,
  addInquiry,
  addApplication,
  listAll,
  updateStatus
};
