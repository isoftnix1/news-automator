import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableKey } from './utils.js';
import { buildPersonalSheetUrl } from './utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(__dirname, '../data');
const DB_PATH = path.join(DATA_DIR, 'app.db');
const DEFAULT_KEYWORDS_PATH = path.resolve(__dirname, '../config/keywords.default.json');

let dbInstance = null;

export function getDefaultKeywordsConfig() {
  try {
    const raw = fs.readFileSync(DEFAULT_KEYWORDS_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { categories: [], regions: ['India', 'worldwide'] };
  }
}

export function getDb() {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'local',
      google_sub TEXT,
      is_verified INTEGER NOT NULL DEFAULT 0,
      otp_code TEXT,
      otp_expires_at INTEGER,
      google_tokens TEXT,
      personal_sheet_id TEXT,
      personal_sheet_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      categories_json TEXT NOT NULL,
      regions_json TEXT NOT NULL,
      news_count INTEGER NOT NULL DEFAULT 10,
      min_score INTEGER NOT NULL DEFAULT 75,
      lookback_hours INTEGER NOT NULL DEFAULT 72,
      auto_email INTEGER NOT NULL DEFAULT 1,
      auto_sheet INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      article_key TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      published_at TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      article_json TEXT NOT NULL,
      evaluation_json TEXT NOT NULL,
      emailed_at TEXT,
      sheet_synced INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, article_key)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      time_hhmm TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      days_of_week TEXT NOT NULL DEFAULT '*',
      duration_days INTEGER,
      start_date TEXT NOT NULL,
      end_date TEXT,
      runs_completed INTEGER NOT NULL DEFAULT 0,
      category TEXT NOT NULL DEFAULT 'All',
      custom_keywords TEXT,
      news_count INTEGER NOT NULL DEFAULT 5,
      min_score INTEGER NOT NULL DEFAULT 75,
      lookback_hours INTEGER NOT NULL DEFAULT 24,
      auto_email INTEGER NOT NULL DEFAULT 1,
      auto_sheet INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_date TEXT,
      last_run_at TEXT,
      last_status TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_user_articles_user_pub
      ON user_articles(user_id, published_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS idx_user_schedules_enabled
      ON user_schedules(enabled, user_id);
  `);

  dbInstance = db;
  return db;
}

export function getSystemSetting(key) {
  const db = getDb();
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(String(key));
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function setSystemSetting(key, value) {
  const db = getDb();
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare(`
    INSERT INTO system_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(String(key), serialized, new Date().toISOString());
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function sanitizeUser(row) {
  if (!row) return null;
  let hasGoogleSheetToken = false;
  if (row.google_tokens) {
    try {
      const parsed = JSON.parse(row.google_tokens);
      hasGoogleSheetToken = Boolean(parsed.access_token || parsed.refresh_token);
    } catch {}
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    authProvider: row.auth_provider,
    isVerified: Boolean(row.is_verified),
    hasGoogleSheetToken,
    personalSheetId: row.personal_sheet_id || null,
    personalSheetUrl: buildPersonalSheetUrl(row.personal_sheet_id, row.email) || row.personal_sheet_url || null,
    createdAt: row.created_at
  };
}

export function findUserById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)) || null;
}

export function findUserByEmail(email) {
  const db = getDb();
  return db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email)) || null;
}

export function ensureUserPreferences(userId) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(Number(userId));
  if (existing) return existing;

  const defaults = getDefaultKeywordsConfig();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO user_preferences (
      user_id, categories_json, regions_json, news_count, min_score, lookback_hours, auto_email, auto_sheet, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(userId),
    JSON.stringify(defaults.categories || []),
    JSON.stringify(defaults.regions || ['India', 'worldwide']),
    10,
    Number(process.env.MIN_RELEVANCE_SCORE || 75),
    Number(process.env.LOOKBACK_HOURS || 72),
    1,
    1,
    now
  );
  return db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(Number(userId));
}

export function createLocalUser({ email, name, passwordHash, otpCode, otpExpiresAt, isVerified = false }) {
  const db = getDb();
  const now = new Date().toISOString();
  const cleanEmail = normalizeEmail(email);
  const res = db.prepare(`
    INSERT INTO users (
      email, name, password_hash, auth_provider, is_verified, otp_code, otp_expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?)
  `).run(
    cleanEmail,
    String(name || cleanEmail.split('@')[0]).trim(),
    passwordHash,
    isVerified ? 1 : 0,
    otpCode || null,
    otpExpiresAt || null,
    now,
    now
  );
  ensureUserPreferences(res.lastInsertRowid);
  return findUserById(res.lastInsertRowid);
}

export function updatePendingLocalSignup({ userId, name, passwordHash, otpCode, otpExpiresAt }) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE users
    SET name = ?, password_hash = ?, otp_code = ?, otp_expires_at = ?, updated_at = ?
    WHERE id = ?
  `).run(String(name).trim(), passwordHash, otpCode, otpExpiresAt, now, Number(userId));
  return findUserById(userId);
}

export function setUserOtp(userId, otpCode, otpExpiresAt) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET otp_code = ?, otp_expires_at = ?, updated_at = ? WHERE id = ?')
    .run(otpCode, otpExpiresAt, now, Number(userId));
}

export function markUserVerified(userId) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires_at = NULL, updated_at = ? WHERE id = ?')
    .run(now, Number(userId));
  return findUserById(userId);
}

export function upsertGoogleUser({ email, name, googleSub, tokens }) {
  const db = getDb();
  const now = new Date().toISOString();
  const cleanEmail = normalizeEmail(email);
  const existing = findUserByEmail(cleanEmail);

  let mergedTokens = tokens || {};
  if (existing?.google_tokens) {
    try {
      const prev = JSON.parse(existing.google_tokens);
      mergedTokens = {
        ...prev,
        ...mergedTokens,
        refresh_token: mergedTokens.refresh_token || prev.refresh_token
      };
    } catch {}
  }

  if (existing) {
    db.prepare(`
      UPDATE users
      SET name = COALESCE(NULLIF(?, ''), name),
          google_sub = COALESCE(?, google_sub),
          is_verified = 1,
          otp_code = NULL,
          otp_expires_at = NULL,
          google_tokens = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      String(name || '').trim(),
      googleSub || null,
      JSON.stringify(mergedTokens),
      now,
      existing.id
    );
    ensureUserPreferences(existing.id);
    return findUserById(existing.id);
  }

  const res = db.prepare(`
    INSERT INTO users (
      email, name, auth_provider, google_sub, is_verified, google_tokens, created_at, updated_at
    ) VALUES (?, ?, 'google', ?, 1, ?, ?, ?)
  `).run(
    cleanEmail,
    String(name || cleanEmail.split('@')[0]).trim(),
    googleSub || null,
    JSON.stringify(mergedTokens),
    now,
    now
  );
  ensureUserPreferences(res.lastInsertRowid);
  return findUserById(res.lastInsertRowid);
}

export function updateUserGoogleTokens(userId, tokens) {
  const db = getDb();
  const existing = findUserById(userId);
  if (!existing) return;
  let merged = tokens || {};
  if (existing.google_tokens) {
    try {
      const prev = JSON.parse(existing.google_tokens);
      merged = { ...prev, ...merged, refresh_token: merged.refresh_token || prev.refresh_token };
    } catch {}
  }
  db.prepare('UPDATE users SET google_tokens = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(merged), new Date().toISOString(), Number(userId));
}

export function updateUserSheet(userId, sheetId) {
  const db = getDb();
  const user = findUserById(userId);
  const sheetUrl = buildPersonalSheetUrl(sheetId, user?.email);
  db.prepare('UPDATE users SET personal_sheet_id = ?, personal_sheet_url = ?, updated_at = ? WHERE id = ?')
    .run(sheetId || null, sheetUrl, new Date().toISOString(), Number(userId));
  return findUserById(userId);
}

export function getUserPreferences(userId) {
  const row = ensureUserPreferences(userId);
  let categories = [];
  let regions = ['India', 'worldwide'];
  try { categories = JSON.parse(row.categories_json); } catch {}
  try { regions = JSON.parse(row.regions_json); } catch {}
  return {
    categories,
    regions,
    newsCount: Number(row.news_count) || 10,
    minScore: row.min_score != null && Number.isFinite(Number(row.min_score)) ? Number(row.min_score) : 75,
    lookbackHours: Number(row.lookback_hours) || 72,
    autoEmail: Boolean(row.auto_email),
    autoSheet: Boolean(row.auto_sheet),
    updatedAt: row.updated_at
  };
}

function normalizeCategoryList(rawCategories) {
  const byKey = new Map();
  for (const raw of rawCategories) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || '').trim().slice(0, 80);
    if (!name || name.toLowerCase() === 'all' || name.toLowerCase() === 'all categories') continue;

    const key = name.toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, { name, keywords: [], seenKw: new Set() });
    }
    const bucket = byKey.get(key);
    const kws = Array.isArray(raw.keywords) ? raw.keywords : [];
    for (const item of kws) {
      const kw = String(item || '').trim().slice(0, 120);
      if (!kw) continue;
      const kwLower = kw.toLowerCase();
      if (!bucket.seenKw.has(kwLower)) {
        bucket.seenKw.add(kwLower);
        bucket.keywords.push(kw);
      }
    }
  }
  return [...byKey.values()].map(({ name, keywords }) => ({ name, keywords }));
}

export function saveUserPreferences(userId, prefs) {
  const db = getDb();
  const current = getUserPreferences(userId);

  const categories = Array.isArray(prefs.categories)
    ? normalizeCategoryList(prefs.categories)
    : current.categories;

  const regions = Array.isArray(prefs.regions) && prefs.regions.length > 0
    ? prefs.regions
    : current.regions;

  const parsedCount = Number(prefs.newsCount);
  const newsCount = prefs.newsCount !== undefined && Number.isFinite(parsedCount)
    ? Math.max(1, Math.min(50, Math.round(parsedCount)))
    : current.newsCount;

  const parsedScore = Number(prefs.minScore);
  const minScore = prefs.minScore !== undefined && Number.isFinite(parsedScore)
    ? Math.max(0, Math.min(100, Math.round(parsedScore)))
    : current.minScore;

  const parsedLookback = Number(prefs.lookbackHours);
  const lookbackHours = prefs.lookbackHours !== undefined && Number.isFinite(parsedLookback)
    ? Math.max(6, Math.min(168, Math.round(parsedLookback)))
    : current.lookbackHours;

  const autoEmail = prefs.autoEmail !== undefined ? (prefs.autoEmail ? 1 : 0) : (current.autoEmail ? 1 : 0);
  const autoSheet = prefs.autoSheet !== undefined ? (prefs.autoSheet ? 1 : 0) : (current.autoSheet ? 1 : 0);

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE user_preferences
    SET categories_json = ?, regions_json = ?, news_count = ?, min_score = ?, lookback_hours = ?, auto_email = ?, auto_sheet = ?, updated_at = ?
    WHERE user_id = ?
  `).run(
    JSON.stringify(categories),
    JSON.stringify(regions),
    newsCount,
    minScore,
    lookbackHours,
    autoEmail,
    autoSheet,
    now,
    Number(userId)
  );

  return getUserPreferences(userId);
}

export function resetUserKeywords(userId) {
  const defaults = getDefaultKeywordsConfig();
  return saveUserPreferences(userId, {
    categories: defaults.categories || [],
    regions: defaults.regions || ['India', 'worldwide']
  });
}

export function getUserArticleKeys(userId) {
  const db = getDb();
  const rows = db.prepare('SELECT article_key FROM user_articles WHERE user_id = ?').all(Number(userId));
  return new Set(rows.map(r => String(r.article_key).toLowerCase()));
}

export function upsertUserArticles(userId, items, { emailedAt = null, sheetSynced = false } = {}) {
  const db = getDb();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO user_articles (
      user_id, article_key, url, title, published_at, score, article_json, evaluation_json, emailed_at, sheet_synced, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, article_key) DO UPDATE SET
      score = excluded.score,
      article_json = excluded.article_json,
      evaluation_json = excluded.evaluation_json,
      emailed_at = COALESCE(excluded.emailed_at, user_articles.emailed_at),
      sheet_synced = CASE WHEN excluded.sheet_synced = 1 THEN 1 ELSE user_articles.sheet_synced END
  `);

  for (const item of items) {
    const a = item.article || item;
    const e = item.evaluation || {};
    const key = stableKey(a).toLowerCase();
    stmt.run(
      Number(userId),
      key,
      a.url || '',
      a.title || '',
      a.publishedAt || now,
      Number(e.score ?? 0),
      JSON.stringify(a),
      JSON.stringify(e),
      emailedAt,
      sheetSynced ? 1 : 0,
      now
    );
  }
}

export function markUserArticlesEmailed(userId, keys) {
  if (!keys.length) return;
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare('UPDATE user_articles SET emailed_at = ? WHERE user_id = ? AND article_key = ?');
  for (const k of keys) {
    stmt.run(now, Number(userId), String(k).toLowerCase());
  }
}

export function markUserArticlesSheetSynced(userId, keys) {
  if (!keys.length) return;
  const db = getDb();
  const stmt = db.prepare('UPDATE user_articles SET sheet_synced = 1 WHERE user_id = ? AND article_key = ?');
  for (const k of keys) {
    stmt.run(Number(userId), String(k).toLowerCase());
  }
}

export function getUserArticles(userId, { q, category, minScore, limit = 200 } = {}) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM user_articles
    WHERE user_id = ?
    ORDER BY COALESCE(published_at, created_at) DESC, id DESC
  `).all(Number(userId));

  let articles = rows.map(r => {
    let article = {};
    let evaluation = {};
    try { article = JSON.parse(r.article_json); } catch {}
    try { evaluation = JSON.parse(r.evaluation_json); } catch {}
    return {
      article,
      evaluation,
      emailedAt: r.emailed_at,
      sheetSynced: Boolean(r.sheet_synced),
      articleKey: r.article_key
    };
  });

  if (category && category !== 'All') {
    const catLower = category.toLowerCase();
    const catRoot = catLower.length >= 5 ? catLower.slice(0, 5) : catLower;
    articles = articles.filter(a => {
      const cat = (a.evaluation?.category || a.article?.categoryHint || '').toLowerCase();
      const keywords = (a.article?.matchedKeywords || []).map(k => k.toLowerCase());
      return cat.includes(catLower) || catLower.includes(cat) ||
             cat.includes(catRoot) ||
             keywords.some(k => k.includes(catLower) || catLower.includes(k));
    });
  }

  if (minScore !== undefined && minScore !== null && minScore !== '') {
    const threshold = Number(minScore) || 0;
    articles = articles.filter(a => (a.evaluation?.score ?? 0) >= threshold);
  }

  if (q) {
    const search = String(q).toLowerCase();
    articles = articles.filter(a => {
      const text = `${a.article?.title || ''} ${a.evaluation?.summary || ''} ${a.evaluation?.companies || ''} ${(a.article?.matchedKeywords || []).join(' ')}`.toLowerCase();
      return text.includes(search);
    });
  }

  return articles.slice(0, Number(limit) || 200);
}

export function listVerifiedUsers() {
  const db = getDb();
  return db.prepare('SELECT * FROM users WHERE is_verified = 1').all();
}

// ==========================================
// USER SCHEDULES (ALARM-STYLE AUTOMATION)
// ==========================================

export function getLocalDateParts(date = new Date(), timezone = 'Asia/Kolkata') {
  let tz = timezone || 'Asia/Kolkata';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'Asia/Kolkata';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short'
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const hour = map.hour === '24' ? '00' : map.hour;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  return {
    timezone: tz,
    localDate: `${map.year}-${map.month}-${map.day}`,
    hhmm: `${hour}:${map.minute}`,
    weekday: weekdayMap[map.weekday] ?? date.getDay()
  };
}

function addDaysToYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysYmd(fromYmd, toYmd) {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  const ms = Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1);
  return Math.round(ms / 86400000);
}

function normalizeTimeHhmm(raw) {
  const match = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) throw new Error('Time must be in HH:MM format (e.g. 08:30)');
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error('Invalid time. Hours must be 00-23 and minutes 00-59.');
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function normalizeDaysOfWeek(raw) {
  if (!raw || raw === '*') return '*';
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  const nums = [...new Set(arr.map(v => Number(String(v).trim())).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
  if (nums.length === 0 || nums.length === 7) return '*';
  return nums.join(',');
}

export function formatScheduleRow(row) {
  if (!row) return null;
  const nowParts = getLocalDateParts(new Date(), row.timezone);
  let daysRemaining = null;
  if (row.duration_days != null) {
    daysRemaining = Math.max(0, Number(row.duration_days) - Number(row.runs_completed || 0));
    if (row.end_date && nowParts.localDate > row.end_date) {
      daysRemaining = 0;
    }
  }

  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    timeHhmm: row.time_hhmm,
    timezone: row.timezone,
    daysOfWeek: row.days_of_week,
    durationDays: row.duration_days != null ? Number(row.duration_days) : null,
    startDate: row.start_date,
    endDate: row.end_date || null,
    runsCompleted: Number(row.runs_completed || 0),
    daysRemaining,
    category: row.category || 'All',
    customKeywords: row.custom_keywords || '',
    newsCount: Number(row.news_count || 5),
    minScore: Number(row.min_score ?? 75),
    lookbackHours: Number(row.lookback_hours || 24),
    autoEmail: Boolean(row.auto_email),
    autoSheet: Boolean(row.auto_sheet),
    enabled: Boolean(row.enabled),
    lastRunDate: row.last_run_date || null,
    lastRunAt: row.last_run_at || null,
    lastStatus: row.last_status || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function listUserSchedules(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM user_schedules
    WHERE user_id = ?
    ORDER BY enabled DESC, time_hhmm ASC, id DESC
  `).all(Number(userId));
  return rows.map(formatScheduleRow);
}

export function getScheduleById(scheduleId, userId) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM user_schedules WHERE id = ? AND user_id = ?').get(Number(scheduleId), Number(userId));
  return formatScheduleRow(row);
}

export function createUserSchedule(userId, payload = {}) {
  const db = getDb();
  const timeHhmm = normalizeTimeHhmm(payload.timeHhmm || payload.time || '08:00');
  const tzParts = getLocalDateParts(new Date(), payload.timezone || 'Asia/Kolkata');
  const daysOfWeek = normalizeDaysOfWeek(payload.daysOfWeek);

  const durationDays = payload.durationDays === null || payload.durationDays === '' || payload.durationDays === undefined
    ? null
    : Math.max(1, Math.min(365, Math.round(Number(payload.durationDays))));

  const startDate = tzParts.localDate;
  const endDate = durationDays ? addDaysToYmd(startDate, durationDays - 1) : null;

  const category = String(payload.category || 'All').trim() || 'All';
  const customKeywords = String(payload.customKeywords || '').trim();
  const label = String(payload.label || `${category === 'All' ? 'All News' : category} Brief`).trim().slice(0, 80);
  const newsCount = Math.max(1, Math.min(50, Math.round(Number(payload.newsCount) || 5)));
  const minScore = Math.max(0, Math.min(100, Math.round(Number(payload.minScore ?? 75))));
  const lookbackHours = Math.max(6, Math.min(168, Math.round(Number(payload.lookbackHours) || 24)));
  const autoEmail = payload.autoEmail === false ? 0 : 1;
  const autoSheet = payload.autoSheet === false ? 0 : 1;
  const enabled = payload.enabled === false ? 0 : 1;
  const now = new Date().toISOString();

  const res = db.prepare(`
    INSERT INTO user_schedules (
      user_id, label, time_hhmm, timezone, days_of_week, duration_days, start_date, end_date,
      runs_completed, category, custom_keywords, news_count, min_score, lookback_hours,
      auto_email, auto_sheet, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(userId), label, timeHhmm, tzParts.timezone, daysOfWeek, durationDays, startDate, endDate,
    category, customKeywords, newsCount, minScore, lookbackHours, autoEmail, autoSheet, enabled, now, now
  );

  return getScheduleById(res.lastInsertRowid, userId);
}

export function updateUserSchedule(scheduleId, userId, payload = {}) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM user_schedules WHERE id = ? AND user_id = ?').get(Number(scheduleId), Number(userId));
  if (!existing) return null;

  const timeHhmm = payload.timeHhmm !== undefined ? normalizeTimeHhmm(payload.timeHhmm) : existing.time_hhmm;
  const tzParts = getLocalDateParts(new Date(), payload.timezone !== undefined ? payload.timezone : existing.timezone);
  const daysOfWeek = payload.daysOfWeek !== undefined ? normalizeDaysOfWeek(payload.daysOfWeek) : existing.days_of_week;

  let durationDays = existing.duration_days;
  let startDate = existing.start_date;
  let endDate = existing.end_date;
  let runsCompleted = Number(existing.runs_completed || 0);

  if (payload.durationDays !== undefined) {
    if (payload.durationDays === null || payload.durationDays === '') {
      durationDays = null;
      endDate = null;
    } else {
      durationDays = Math.max(1, Math.min(365, Math.round(Number(payload.durationDays))));
      // Reset window from today when duration is explicitly updated
      startDate = tzParts.localDate;
      endDate = addDaysToYmd(startDate, durationDays - 1);
      runsCompleted = 0;
    }
  }

  const category = payload.category !== undefined ? (String(payload.category).trim() || 'All') : existing.category;
  const customKeywords = payload.customKeywords !== undefined ? String(payload.customKeywords).trim() : (existing.custom_keywords || '');
  const label = payload.label !== undefined ? String(payload.label).trim().slice(0, 80) : existing.label;
  const newsCount = payload.newsCount !== undefined ? Math.max(1, Math.min(50, Math.round(Number(payload.newsCount) || 5))) : existing.news_count;
  const minScore = payload.minScore !== undefined ? Math.max(0, Math.min(100, Math.round(Number(payload.minScore ?? 75)))) : existing.min_score;
  const lookbackHours = payload.lookbackHours !== undefined ? Math.max(6, Math.min(168, Math.round(Number(payload.lookbackHours) || 24))) : existing.lookback_hours;
  const autoEmail = payload.autoEmail !== undefined ? (payload.autoEmail ? 1 : 0) : existing.auto_email;
  const autoSheet = payload.autoSheet !== undefined ? (payload.autoSheet ? 1 : 0) : existing.auto_sheet;
  let enabled = payload.enabled !== undefined ? (payload.enabled ? 1 : 0) : existing.enabled;

  // If user edits trigger time, duration, or re-enables an alarm, allow it to run at the new time today
  const shouldResetLastRunDate =
    timeHhmm !== existing.time_hhmm ||
    payload.durationDays !== undefined ||
    (!existing.enabled && enabled === 1);
  const lastRunDate = shouldResetLastRunDate ? null : existing.last_run_date;

  // If user re-enables an already-completed finite schedule, start a fresh duration window from today
  if (enabled === 1 && durationDays && (runsCompleted >= durationDays || (endDate && tzParts.localDate > endDate))) {
    startDate = tzParts.localDate;
    endDate = addDaysToYmd(startDate, durationDays - 1);
    runsCompleted = 0;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE user_schedules
    SET label = ?, time_hhmm = ?, timezone = ?, days_of_week = ?, duration_days = ?, start_date = ?, end_date = ?,
        runs_completed = ?, category = ?, custom_keywords = ?, news_count = ?, min_score = ?, lookback_hours = ?,
        auto_email = ?, auto_sheet = ?, enabled = ?, last_run_date = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    label || existing.label, timeHhmm, tzParts.timezone, daysOfWeek, durationDays, startDate, endDate,
    runsCompleted, category, customKeywords, newsCount, minScore, lookbackHours,
    autoEmail, autoSheet, enabled, lastRunDate, now, Number(scheduleId), Number(userId)
  );

  return getScheduleById(scheduleId, userId);
}

export function deleteUserSchedule(scheduleId, userId) {
  const db = getDb();
  const res = db.prepare('DELETE FROM user_schedules WHERE id = ? AND user_id = ?').run(Number(scheduleId), Number(userId));
  return res.changes > 0;
}

export function listEnabledSchedules() {
  const db = getDb();
  return db.prepare(`
    SELECT s.*, u.email AS user_email, u.name AS user_name
    FROM user_schedules s
    JOIN users u ON u.id = s.user_id
    WHERE s.enabled = 1 AND u.is_verified = 1
  `).all();
}

export function recordScheduleRun(scheduleId, { localDate, statusText, incrementRun = true, disableAfterRun = false } = {}) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE user_schedules
    SET runs_completed = runs_completed + ?,
        last_run_date = COALESCE(?, last_run_date),
        last_run_at = ?,
        last_status = ?,
        enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
        updated_at = ?
    WHERE id = ?
  `).run(
    incrementRun ? 1 : 0,
    localDate || null,
    now,
    statusText || null,
    disableAfterRun ? 1 : 0,
    now,
    Number(scheduleId)
  );
}
