export function cleanText(value = '') {
  return String(value).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
}

export function normalizeUrl(raw = '') {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref|source)/i.test(key)) u.searchParams.delete(key);
    }
    return u.toString().replace(/\/$/, '');
  } catch { return String(raw).trim(); }
}

export function stableKey(article) {
  const url = normalizeUrl(article.url || '');
  if (url) return url.toLowerCase();
  return cleanText(article.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function buildPersonalSheetUrl(sheetId, userEmail = '') {
  if (!sheetId) return null;
  const base = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  if (!cleanEmail) return base;
  return `${base}?authuser=${encodeURIComponent(cleanEmail)}&usp=sharing`;
}

export function log(level, ...args) {
  const levels = { error: 0, warn: 1, info: 2, debug: 3 };
  const configured = levels[(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? 2;
  if ((levels[level] ?? 2) <= configured) console.log(`[${new Date().toISOString()}] [${level.toUpperCase()}]`, ...args);
}

export function getScheduleConfig() {
  const timezone = process.env.SCHEDULE_TIMEZONE || 'Asia/Kolkata';

  if (process.env.SCHEDULE_CRON) {
    const expr = process.env.SCHEDULE_CRON.trim();
    return {
      cronExpression: expr,
      timezone,
      description: `${expr} (${timezone})`
    };
  }

  if (process.env.SCHEDULE_TIME) {
    const raw = process.env.SCHEDULE_TIME.trim();
    const [h, m = '0'] = raw.split(':');
    const hour = Math.max(0, Math.min(23, Number(h) || 7));
    const minute = Math.max(0, Math.min(59, Number(m) || 0));
    const expr = `${minute} ${hour} * * *`;
    return {
      cronExpression: expr,
      timezone,
      description: `Daily at ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} (${timezone})`
    };
  }

  if (process.env.SEARCH_EVERY_HOURS && !process.env.SCHEDULE_CRON) {
    const everyHours = Math.max(1, Math.min(23, Number(process.env.SEARCH_EVERY_HOURS)));
    const expr = `0 */${everyHours} * * *`;
    return {
      cronExpression: expr,
      timezone,
      description: `Every ${everyHours} hours (${timezone})`
    };
  }

  // Default: Daily at 7:00 AM IST (Asia/Kolkata)
  return {
    cronExpression: '0 7 * * *',
    timezone,
    description: `Daily at 07:00 AM (${timezone})`
  };
}

