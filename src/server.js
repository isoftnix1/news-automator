import 'dotenv/config';
import express from 'express';
import cron from 'node-cron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';
import { discoverArticles } from './discovery.js';
import { evaluateArticle } from './evaluator.js';
import {
  getClientEmail,
  ensureUserPersonalSheet,
  appendArticlesToSheet,
  readExistingUrlsFromSheet
} from './sheets.js';
import { runCycle } from './index.js';
import { stableKey, log, getScheduleConfig, buildPersonalSheetUrl } from './utils.js';
import {
  getDb,
  sanitizeUser,
  findUserById,
  findUserByEmail,
  createLocalUser,
  updatePendingLocalSignup,
  setUserOtp,
  markUserVerified,
  upsertGoogleUser,
  updateUserGoogleTokens,
  updateUserSheet,
  getUserPreferences,
  saveUserPreferences,
  resetUserKeywords,
  getUserArticleKeys,
  upsertUserArticles,
  getUserArticles,
  markUserArticlesEmailed,
  markUserArticlesSheetSynced,
  listVerifiedUsers,
  getSystemSetting,
  setSystemSetting,
  getLocalDateParts,
  listUserSchedules,
  getScheduleById,
  createUserSchedule,
  updateUserSchedule,
  deleteUserSchedule,
  listEnabledSchedules,
  recordScheduleRun
} from './db.js';
import {
  hashPassword,
  verifyPassword,
  generateOtpCode,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  requireAuth,
  isGoogleOAuthConfigured,
  getGoogleRedirectUri,
  createOAuthClient,
  createGoogleAuthUrl,
  verifyGoogleOAuthState
} from './auth.js';
import {
  isMailerConfigured,
  isGmailApiMailerConfigured,
  sendOtpEmail,
  sendNewsDigestEmail
} from './mailer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;

// Initialize SQLite tables on startup
getDb();

app.set('trust proxy', 1);
app.use(express.json());

// Protect dashboard entry page before serving static files
app.get(['/', '/index.html'], (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.redirect('/login.html');
  }
  return res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.use(express.static(path.join(__dirname, '../public')));

const scanningUsers = new Set();
const runningSchedules = new Set();
const syncingUsers = new Set();

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

async function resolveUserSheet(user) {
  const botDriveTokens = getSystemSetting('bot_drive_tokens');
  return ensureUserPersonalSheet(user, {
    onTokensUpdate: (newTokens) => updateUserGoogleTokens(user.id, newTokens),
    onSheetCreated: (newSheetId) => updateUserSheet(user.id, newSheetId),
    botDriveTokens,
    onBotTokensUpdate: (newTokens) => {
      const prev = getSystemSetting('bot_drive_tokens') || {};
      setSystemSetting('bot_drive_tokens', {
        ...prev,
        ...newTokens,
        refresh_token: newTokens.refresh_token || prev.refresh_token
      });
    }
  });
}

async function syncPendingUserArticles(user, { minScoreOverride } = {}) {
  const userId = Number(user.id);
  if (syncingUsers.has(userId)) {
    return { skipped: true, syncedCount: 0, sheetUrl: user.personal_sheet_url || null };
  }
  syncingUsers.add(userId);
  try {
    const freshUser = findUserById(userId);
    const prefs = getUserPreferences(userId);
    const minScore = minScoreOverride !== undefined ? Number(minScoreOverride) : prefs.minScore;
    const stored = getUserArticles(userId, { minScore, limit: 500 });
    const pending = stored.filter(a => !a.sheetSynced);

    const { sheets, spreadsheetId, mode } = await resolveUserSheet(freshUser);
    const sheetUrl = buildPersonalSheetUrl(spreadsheetId, freshUser?.email || user.email);

    if (pending.length === 0) {
      return { syncedCount: 0, sheetUrl, spreadsheetId, mode };
    }

    const existingUrls = await readExistingUrlsFromSheet(sheets, spreadsheetId);
    const toAppend = pending.filter(item => !existingUrls.has(stableKey(item.article).toLowerCase()));
    if (toAppend.length > 0) {
      await appendArticlesToSheet(sheets, spreadsheetId, toAppend);
    }
    markUserArticlesSheetSynced(userId, pending.map(p => p.articleKey));

    return {
      syncedCount: toAppend.length,
      markedCount: pending.length,
      sheetUrl,
      spreadsheetId,
      mode
    };
  } finally {
    syncingUsers.delete(userId);
  }
}

function buildBalancedCandidates(fresh, categoryFilter, keywordFilter) {
  let pool = fresh;

  if (keywordFilter) {
    const kw = keywordFilter.toLowerCase();
    pool = pool.filter(a =>
      `${a.title} ${a.description}`.toLowerCase().includes(kw) ||
      (a.matchedKeywords || []).some(k => k.toLowerCase().includes(kw))
    );
  }

  if (categoryFilter && categoryFilter !== 'All') {
    const cat = categoryFilter.toLowerCase();
    pool = pool.filter(a =>
      (a.categoryHint || '').toLowerCase().includes(cat) ||
      (a.matchedKeywords || []).some(k => k.toLowerCase().includes(cat))
    );
  }

  if (keywordFilter || (categoryFilter && categoryFilter !== 'All')) {
    return pool;
  }

  // Round-robin across categories so every configured topic gets representation
  const byCategory = new Map();
  for (const item of pool) {
    const cat = item.categoryHint || item.matchedKeywords?.[0] || 'General';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(item);
  }

  const ordered = [];
  const buckets = Array.from(byCategory.values());
  while (buckets.some(b => b.length > 0)) {
    for (const bucket of buckets) {
      if (bucket.length > 0) ordered.push(bucket.shift());
    }
  }
  return ordered;
}

async function runScanForUser(user, overrides = {}) {
  const userId = Number(user.id);
  if (scanningUsers.has(userId)) {
    const err = new Error('A news scan is already actively running for your account. Please wait.');
    err.status = 429;
    throw err;
  }

  scanningUsers.add(userId);
  const started = Date.now();
  try {
    const prefs = getUserPreferences(userId);
    const requestedCount = Math.max(1, Math.min(50, Number(overrides.newsCount || prefs.newsCount || 10)));
    const minScore = overrides.minScore !== undefined ? Number(overrides.minScore) : prefs.minScore;
    const lookbackHours = overrides.lookbackHours !== undefined ? Number(overrides.lookbackHours) : prefs.lookbackHours;
    const shouldEmail = overrides.autoEmail !== undefined ? Boolean(overrides.autoEmail) : prefs.autoEmail;
    const shouldSheet = overrides.autoSheet !== undefined ? Boolean(overrides.autoSheet) : prefs.autoSheet;

    log('info', `[User ${user.email}] Starting scan (target newsCount=${requestedCount}, minScore=${minScore}, lookback=${lookbackHours}h)...`);

    let targetCategories = prefs.categories;
    if (overrides.customKeywords && String(overrides.customKeywords).trim()) {
      const customList = [...new Set(String(overrides.customKeywords).split(',').map(s => s.trim()).filter(Boolean))];
      if (customList.length > 0) {
        const catName = overrides.category && overrides.category !== 'All' ? overrides.category : 'Custom Alert';
        targetCategories = [{ name: catName, keywords: customList }];
      }
    } else if (overrides.category && overrides.category !== 'All') {
      const matchedCat = prefs.categories.filter(c => c.name.toLowerCase() === String(overrides.category).toLowerCase());
      if (matchedCat.length > 0) {
        if (!matchedCat[0].keywords?.length) {
          const err = new Error(`Category "${matchedCat[0].name}" has no keywords yet. Please add at least one keyword before scanning.`);
          err.status = 400;
          throw err;
        }
        targetCategories = matchedCat;
      }
    }

    if (!targetCategories.some(c => Array.isArray(c.keywords) && c.keywords.length > 0)) {
      const err = new Error('Please add at least one search keyword before running a scan.');
      err.status = 400;
      throw err;
    }

    const candidates = await discoverArticles({
      keywords: { categories: targetCategories, regions: prefs.regions },
      lookbackHours
    });

    const seen = getUserArticleKeys(userId);
    const fresh = candidates.filter(a => !seen.has(stableKey(a).toLowerCase()));
    const orderedPool = buildBalancedCandidates(
      fresh,
      overrides.customKeywords ? 'All' : overrides.category,
      overrides.keyword
    );

    // Evaluate enough candidates to satisfy requestedCount (bounded by safety cap)
    const maxEvalBudget = Math.min(
      orderedPool.length,
      Math.max(requestedCount * 2, Number(process.env.MAX_EVALUATIONS_PER_RUN || 25))
    );

    const evaluatedResults = [];
    const qualified = [];

    for (let i = 0; i < maxEvalBudget; i++) {
      if (qualified.length >= requestedCount) break;
      const article = orderedPool[i];
      try {
        const evaluation = await evaluateArticle(article);
        const item = { article, evaluation };
        evaluatedResults.push(item);
        if ((evaluation.score ?? 0) >= minScore) {
          qualified.push(item);
        }
        log('info', `[User ${user.email}] Scored ${evaluation.score}/100: ${article.title}`);
      } catch (err) {
        log('warn', `[User ${user.email}] Evaluation skipped: ${article.title}: ${err.message}`);
      }
      await new Promise(r => setTimeout(r, 250));
    }

    const finalQualified = qualified.slice(0, requestedCount);

    // Persist evaluated items so we don't re-score the same articles on next scan
    if (evaluatedResults.length > 0) {
      upsertUserArticles(userId, evaluatedResults);
    }

    // Sync qualified + any previously unsynced items to user's personal Google Sheet automatically
    let sheetsSynced = 0;
    let sheetsError = null;
    let sheetUrl = buildPersonalSheetUrl(user.personal_sheet_id, user.email);

    if (shouldSheet) {
      try {
        const syncRes = await syncPendingUserArticles(findUserById(userId), { minScoreOverride: minScore });
        sheetsSynced = syncRes.syncedCount || 0;
        if (syncRes.sheetUrl) sheetUrl = syncRes.sheetUrl;
      } catch (err) {
        sheetsError = err.message;
        log('warn', `[User ${user.email}] Personal sheet sync skipped: ${err.message}`);
      }
    }

    // Send digest email to user's logged-in Gmail
    let emailResult = { sent: false, skipped: true };
    if (shouldEmail && finalQualified.length > 0) {
      try {
        emailResult = await sendNewsDigestEmail(
          user.email,
          user.name,
          finalQualified,
          sheetUrl,
          {
            scheduleLabel: overrides.scheduleLabel,
            completionNote: overrides.completionNote
          }
        );
        if (emailResult.sent) {
          markUserArticlesEmailed(userId, finalQualified.map(i => stableKey(i.article)));
        }
      } catch (err) {
        emailResult = { sent: false, error: err.message };
        log('warn', `[User ${user.email}] Email digest failed: ${err.message}`);
      }
    }

    return {
      success: true,
      timeMs: Date.now() - started,
      discoveredCount: candidates.length,
      freshCount: fresh.length,
      evaluatedCount: evaluatedResults.length,
      requestedCount,
      acceptedCount: finalQualified.length,
      sheetsSynced,
      sheetsError,
      sheetUrl,
      emailResult,
      articles: finalQualified
    };
  } finally {
    scanningUsers.delete(userId);
  }
}

// ==========================================
// AUTHENTICATION ENDPOINTS
// ==========================================

app.get('/api/auth/providers', (req, res) => {
  res.json({
    googleOAuthEnabled: isGoogleOAuthConfigured(),
    mailerConfigured: isMailerConfigured()
  });
});

app.get('/api/auth/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ authenticated: false });
  }
  const preferences = getUserPreferences(user.id);
  res.json({
    authenticated: true,
    user: sanitizeUser(user),
    preferences,
    googleOAuthEnabled: isGoogleOAuthConfigured(),
    mailerConfigured: isMailerConfigured()
  });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid Gmail / email address.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const existing = findUserByEmail(cleanEmail);
    if (existing && existing.is_verified) {
      return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    }

    const passwordHash = hashPassword(password);
    const otpCode = generateOtpCode();
    const otpExpiresAt = Date.now() + 15 * 60 * 1000;

    let user;
    if (existing && !existing.is_verified) {
      user = updatePendingLocalSignup({
        userId: existing.id,
        name: name || existing.name,
        passwordHash,
        otpCode,
        otpExpiresAt
      });
    } else {
      user = createLocalUser({
        email: cleanEmail,
        name: name || cleanEmail.split('@')[0],
        passwordHash,
        otpCode,
        otpExpiresAt,
        isVerified: false
      });
    }

    const mailRes = await sendOtpEmail(cleanEmail, otpCode, user.name);
    res.json({
      success: true,
      requiresVerification: true,
      email: cleanEmail,
      emailSent: mailRes.sent,
      simulated: mailRes.simulated,
      devOtp: mailRes.devOtp,
      message: mailRes.sent
        ? `Verification OTP sent to ${cleanEmail}.`
        : `SMTP not configured yet. Use OTP from server log${mailRes.devOtp ? ` (${mailRes.devOtp})` : ''}.`
    });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed: ' + err.message });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const otp = String(req.body?.otp || '').trim();

    const user = findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    if (user.is_verified) {
      setSessionCookie(res, user.id);
      return res.json({ success: true, user: sanitizeUser(user) });
    }
    if (!user.otp_code || user.otp_code !== otp) {
      return res.status(400).json({ error: 'Invalid verification code.' });
    }
    if (!user.otp_expires_at || Date.now() > Number(user.otp_expires_at)) {
      return res.status(400).json({ error: 'Verification code expired. Please request a new code.' });
    }

    let verified = markUserVerified(user.id);
    if (!verified.personal_sheet_id) {
      try {
        await resolveUserSheet(verified);
        verified = findUserById(verified.id);
      } catch (sheetErr) {
        log('warn', `[Signup] Auto-sheet creation deferred for ${verified.email}: ${sheetErr.message}`);
      }
    }

    setSessionCookie(res, verified.id);
    res.json({ success: true, user: sanitizeUser(verified) });
  } catch (err) {
    res.status(500).json({ error: 'Verification failed: ' + err.message });
  }
});

app.post('/api/auth/resend-otp', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const user = findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    if (user.is_verified) {
      return res.json({ success: true, message: 'Account is already verified.' });
    }

    const otpCode = generateOtpCode();
    const otpExpiresAt = Date.now() + 15 * 60 * 1000;
    setUserOtp(user.id, otpCode, otpExpiresAt);
    const mailRes = await sendOtpEmail(cleanEmail, otpCode, user.name);

    res.json({
      success: true,
      emailSent: mailRes.sent,
      simulated: mailRes.simulated,
      devOtp: mailRes.devOtp,
      message: mailRes.sent
        ? `New OTP sent to ${cleanEmail}.`
        : `SMTP not configured. Use OTP${mailRes.devOtp ? `: ${mailRes.devOtp}` : ' from server logs'}.`
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not resend OTP: ' + err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const user = findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.password_hash) {
      return res.status(400).json({ error: 'This account uses Google Sign-In. Please click "Sign in with Google".' });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.is_verified) {
      return res.status(403).json({
        error: 'Please verify your Gmail OTP before signing in.',
        requiresVerification: true,
        email: cleanEmail
      });
    }

    setSessionCookie(res, user.id);
    res.json({ success: true, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Login failed: ' + err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

app.get('/auth/google', (req, res) => {
  if (!isGoogleOAuthConfigured()) {
    return res.redirect('/login.html?error=' + encodeURIComponent('Google OAuth is not configured yet in .env (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).'));
  }
  const url = createGoogleAuthUrl(req, res, { mode: 'user' });
  return res.redirect(url);
});

// Admin/bot route to authorize Gmail API (HTTPS port 443) for sending emails on Render Free tier
app.get('/auth/google-bot', (req, res) => {
  if (!isGoogleOAuthConfigured()) {
    return res.redirect('/login.html?error=' + encodeURIComponent('Google OAuth is not configured yet in .env.'));
  }
  const url = createGoogleAuthUrl(req, res, { mode: 'bot_mailer' });
  return res.redirect(url);
});

app.get('/auth/google/callback', async (req, res) => {
  try {
    if (req.query.error) {
      return res.redirect('/login.html?error=' + encodeURIComponent(`Google Sign-In cancelled: ${req.query.error}`));
    }
    const { code, state } = req.query;
    const stateCheck = code ? verifyGoogleOAuthState(req, res, state) : null;
    if (!stateCheck?.ok) {
      return res.redirect('/login.html?error=' + encodeURIComponent('Invalid Google OAuth state. Please try again.'));
    }

    const redirectUri = getGoogleRedirectUri(req);
    const client = createOAuthClient(redirectUri);
    const { tokens } = await client.getToken(String(code));
    client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const { data: profile } = await oauth2.userinfo.get();
    if (!profile?.email) {
      return res.redirect('/login.html?error=' + encodeURIComponent('Could not read email from Google account.'));
    }

    let user = upsertGoogleUser({
      email: profile.email,
      name: profile.name || profile.email.split('@')[0],
      googleSub: profile.id,
      tokens
    });

    const botEmail = (process.env.ADMIN_DRIVE_EMAIL || process.env.SMTP_USER || '').trim().toLowerCase();
    const isBotAccount = !botEmail || profile.email.trim().toLowerCase() === botEmail;

    // If the bot/admin Gmail signs in, store its Drive tokens so Gmail+Password users also get auto-created Sheets
    if (botEmail && profile.email.trim().toLowerCase() === botEmail) {
      const prev = getSystemSetting('bot_drive_tokens') || {};
      setSystemSetting('bot_drive_tokens', {
        ...prev,
        ...tokens,
        refresh_token: tokens.refresh_token || prev.refresh_token
      });
      log('info', `[OAuth] Saved bot Drive tokens from ${profile.email} for auto-creating Gmail+Password user sheets.`);
    }

    if (stateCheck.mode === 'bot_mailer') {
      if (!isBotAccount) {
        return res.redirect('/?mailer=wrong_account');
      }
      const prevMail = getSystemSetting('bot_mail_tokens') || {};
      setSystemSetting('bot_mail_tokens', {
        ...prevMail,
        ...tokens,
        refresh_token: tokens.refresh_token || prevMail.refresh_token
      });
      const prevDrive = getSystemSetting('bot_drive_tokens') || {};
      setSystemSetting('bot_drive_tokens', {
        ...prevDrive,
        ...tokens,
        refresh_token: tokens.refresh_token || prevDrive.refresh_token
      });
      log('info', `[OAuth] Saved Gmail API mailer tokens from ${profile.email} (HTTPS email delivery ready).`);
    }

    // Auto-create user's personal Google Sheet right on Google Sign-In if missing
    if (!user.personal_sheet_id) {
      try {
        await resolveUserSheet(user);
        user = findUserById(user.id);
      } catch (sheetErr) {
        log('warn', `[OAuth] Could not auto-create sheet on login for ${user.email}: ${sheetErr.message}`);
      }
    }

    setSessionCookie(res, user.id);
    return res.redirect(stateCheck.mode === 'bot_mailer' ? '/?mailer=connected' : '/');
  } catch (err) {
    log('error', `[OAuth] Callback failed: ${err.message}`);
    return res.redirect('/login.html?error=' + encodeURIComponent('Google Sign-In failed: ' + err.message));
  }
});

// ==========================================
// USER-SCOPED DASHBOARD API ENDPOINTS
// ==========================================

// 1. Get / Save User Keywords & Parameters
app.get('/api/keywords', requireAuth, (req, res) => {
  const prefs = getUserPreferences(req.user.id);
  res.json({
    categories: prefs.categories,
    regions: prefs.regions,
    newsCount: prefs.newsCount,
    minScore: prefs.minScore,
    lookbackHours: prefs.lookbackHours,
    autoEmail: prefs.autoEmail,
    autoSheet: prefs.autoSheet
  });
});

app.post('/api/keywords', requireAuth, (req, res) => {
  try {
    const { categories, regions, newsCount, minScore, lookbackHours, autoEmail, autoSheet } = req.body || {};
    if (categories !== undefined) {
      if (!Array.isArray(categories)) {
        return res.status(400).json({ error: 'Categories must be an array' });
      }
      for (const c of categories) {
        const name = String(c?.name || '').trim();
        if (!name || name.toLowerCase() === 'all' || name.toLowerCase() === 'all categories') {
          return res.status(400).json({ error: 'Please provide a valid category name (cannot be empty or "All").' });
        }
      }
    }
    const updated = saveUserPreferences(req.user.id, {
      categories,
      regions,
      newsCount,
      minScore,
      lookbackHours,
      autoEmail,
      autoSheet
    });
    log('info', `[User ${req.user.email}] Updated preferences/keywords (categories=${updated.categories.length}, newsCount=${updated.newsCount})`);
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save keywords: ' + err.message });
  }
});

app.post('/api/keywords/reset', requireAuth, (req, res) => {
  try {
    const updated = resetUserKeywords(req.user.id);
    log('info', `[User ${req.user.email}] Reset keywords to defaults`);
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset keywords: ' + err.message });
  }
});

app.get('/api/preferences', requireAuth, (req, res) => {
  res.json(getUserPreferences(req.user.id));
});

app.post('/api/preferences', requireAuth, (req, res) => {
  try {
    const updated = saveUserPreferences(req.user.id, req.body || {});
    res.json({ success: true, preferences: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 2. Get User's Stored Articles
app.get('/api/articles', requireAuth, (req, res) => {
  try {
    const { q, category, minScore, limit } = req.query;
    const prefs = getUserPreferences(req.user.id);
    const effectiveMinScore = minScore !== undefined ? minScore : prefs.minScore;
    const articles = getUserArticles(req.user.id, {
      q,
      category,
      minScore: effectiveMinScore,
      limit: limit ? Number(limit) : 200
    });
    res.json({
      total: articles.length,
      articles
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load articles: ' + err.message });
  }
});

// 3. Trigger Scan & Discovery on Demand (for logged-in user)
app.post('/api/scan', requireAuth, async (req, res) => {
  try {
    const result = await runScanForUser(req.user, req.body || {});
    res.json(result);
  } catch (err) {
    const status = err.status || 500;
    log('error', `[User ${req.user.email}] Scan failed: ${err.message}`);
    res.status(status).json({ error: err.message });
  }
});

// 4. Push single article to user's personal Google Sheet
app.post('/api/articles/push', requireAuth, async (req, res) => {
  try {
    const item = req.body?.item;
    if (!item) return res.status(400).json({ error: 'Item is required' });

    const { sheets, spreadsheetId } = await resolveUserSheet(req.user);
    await appendArticlesToSheet(sheets, spreadsheetId, [item]);
    markUserArticlesSheetSynced(req.user.id, [stableKey(item.article || item)]);
    res.json({
      success: true,
      sheetUrl: buildPersonalSheetUrl(spreadsheetId, req.user.email),
      message: 'Article saved to your personal Google Sheet'
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to push article: ' + err.message });
  }
});

// 5. Email user's latest qualified articles manually
app.post('/api/articles/email', requireAuth, async (req, res) => {
  try {
    const prefs = getUserPreferences(req.user.id);
    const count = Math.max(1, Math.min(50, Number(req.body?.newsCount || prefs.newsCount || 10)));
    const articles = getUserArticles(req.user.id, { minScore: prefs.minScore, limit: count });

    if (!articles.length) {
      return res.status(400).json({ error: 'No qualified articles available yet. Click "Find Latest News" first.' });
    }

    const emailRes = await sendNewsDigestEmail(
      req.user.email,
      req.user.name,
      articles,
      buildPersonalSheetUrl(req.user.personal_sheet_id, req.user.email)
    );

    if (emailRes.sent) {
      markUserArticlesEmailed(req.user.id, articles.map(a => a.articleKey));
    }

    res.json({
      success: true,
      ...emailRes,
      count: articles.length,
      message: emailRes.sent
        ? `Sent ${articles.length} news articles to ${req.user.email}!`
        : `SMTP not configured in .env (${emailRes.reason || 'check SMTP_USER / SMTP_PASS'}).`
    });
  } catch (err) {
    res.status(500).json({ error: 'Email failed: ' + err.message });
  }
});

// 6. Sync all unsynced qualified articles to user's personal Google Sheet
app.post('/api/sync', requireAuth, async (req, res) => {
  try {
    const syncRes = await syncPendingUserArticles(req.user);
    res.json({
      success: true,
      syncedCount: syncRes.syncedCount,
      sheetUrl: syncRes.sheetUrl,
      message: syncRes.syncedCount > 0
        ? `Synced ${syncRes.syncedCount} new articles to your Google Sheet!`
        : 'All your qualified articles are already in your Google Sheet.'
    });
  } catch (err) {
    res.status(500).json({ error: 'Sync failed: ' + err.message });
  }
});

// 7. Create or Link Personal Google Sheet
app.post('/api/sheet/create', requireAuth, async (req, res) => {
  try {
    const freshUser = findUserById(req.user.id);
    let tokens = null;
    try { tokens = freshUser.google_tokens ? JSON.parse(freshUser.google_tokens) : null; } catch {}
    if (!tokens || (!tokens.access_token && !tokens.refresh_token)) {
      return res.status(400).json({
        error: 'Please connect Google Sign-In first so we can auto-create a Sheet in your Google Drive.'
      });
    }

    const { sheets, spreadsheetId } = await ensureUserPersonalSheet(
      { ...freshUser, personal_sheet_id: null },
      {
        onTokensUpdate: (newTokens) => updateUserGoogleTokens(freshUser.id, newTokens),
        onSheetCreated: (newId) => updateUserSheet(freshUser.id, newId)
      }
    );

    const prefs = getUserPreferences(freshUser.id);
    const stored = getUserArticles(freshUser.id, { minScore: prefs.minScore, limit: 200 });
    if (stored.length > 0) {
      await appendArticlesToSheet(sheets, spreadsheetId, stored);
      markUserArticlesSheetSynced(freshUser.id, stored.map(s => s.articleKey));
    }

    res.json({
      success: true,
      connected: true,
      sheetId: spreadsheetId,
      sheetUrl: buildPersonalSheetUrl(spreadsheetId, freshUser.email),
      syncedCount: stored.length,
      message: `Created your personal Google Sheet and synced ${stored.length} articles!`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sheet/config', requireAuth, async (req, res) => {
  try {
    const { sheetUrl, sheetId } = req.body || {};
    let targetId = sheetId;
    if (sheetUrl) {
      const match = String(sheetUrl).match(/\/d\/([a-zA-Z0-9-_]+)/);
      targetId = match ? match[1] : String(sheetUrl).trim();
    }
    if (!targetId) {
      return res.status(400).json({ error: 'Valid Google Sheet ID or URL is required' });
    }

    const updatedUser = updateUserSheet(req.user.id, targetId);

    try {
      const { sheets, spreadsheetId } = await resolveUserSheet(updatedUser);
      const prefs = getUserPreferences(req.user.id);
      const stored = getUserArticles(req.user.id, { minScore: prefs.minScore, limit: 200 });
      const existingUrls = await readExistingUrlsFromSheet(sheets, spreadsheetId);
      const toSync = stored.filter(item => !existingUrls.has(stableKey(item.article).toLowerCase()));
      if (toSync.length > 0) {
        await appendArticlesToSheet(sheets, spreadsheetId, toSync);
      }
      markUserArticlesSheetSynced(req.user.id, stored.map(s => s.articleKey));

      res.json({
        success: true,
        connected: true,
        sheetId: spreadsheetId,
        sheetUrl: buildPersonalSheetUrl(spreadsheetId, updatedUser.email),
        syncedCount: toSync.length,
        message: `Connected! Synced ${toSync.length} articles to your Google Sheet.`
      });
    } catch (err) {
      res.json({
        success: true,
        connected: false,
        sheetId: targetId,
        sheetUrl: buildPersonalSheetUrl(targetId, updatedUser.email),
        error: err.message
      });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. User-Scoped Service Status
app.get('/api/status', requireAuth, async (req, res) => {
  try {
    const email = await getClientEmail();
    const user = findUserById(req.user.id);
    const prefs = getUserPreferences(user.id);
    const stored = getUserArticles(user.id, { minScore: prefs.minScore, limit: 500 });
    const unsyncedCount = stored.filter(a => !a.sheetSynced).length;

    let sheetsConnected = false;
    let sheetsError = null;
    let sheetId = user.personal_sheet_id || null;
    let sheetUrl = buildPersonalSheetUrl(sheetId, user.email);
    let sheetsMode = null;
    let effectiveUnsyncedCount = unsyncedCount;

    if (sheetId || user.google_tokens || getSystemSetting('bot_drive_tokens')) {
      try {
        const resolved = await resolveUserSheet(user);
        sheetsConnected = Boolean(resolved.sheets);
        sheetId = resolved.spreadsheetId;
        sheetUrl = buildPersonalSheetUrl(sheetId, user.email);
        sheetsMode = resolved.mode;

        if (sheetsConnected && prefs.autoSheet && effectiveUnsyncedCount > 0) {
          const autoRes = await syncPendingUserArticles(findUserById(user.id));
          if (!autoRes.skipped) {
            effectiveUnsyncedCount = getUserArticles(user.id, { minScore: prefs.minScore, limit: 500 })
              .filter(a => !a.sheetSynced).length;
          }
        }
      } catch (err) {
        sheetsError = err.message;
      }
    } else {
      sheetsError = 'No personal Google Sheet linked yet.';
    }

    res.json({
      user: sanitizeUser(user),
      preferences: prefs,
      serviceAccount: email,
      sheetId,
      sheetUrl,
      sheetsConnected,
      sheetsError,
      sheetsMode,
      geminiModel: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
      minScore: prefs.minScore,
      totalStored: stored.length,
      queueCount: effectiveUnsyncedCount,
      isScanning: scanningUsers.has(user.id),
      mailerConfigured: isMailerConfigured(),
      gmailApiMailerConnected: isGmailApiMailerConfigured(),
      googleOAuthEnabled: isGoogleOAuthConfigured(),
      schedules: listUserSchedules(user.id),
      schedule: getScheduleConfig().description
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// USER SCHEDULES (ALARM-STYLE AUTOMATION)
// ==========================================

async function executeScheduledAlarm(sched, localDate, { isManualTest = false } = {}) {
  const schedId = Number(sched.id);
  if (runningSchedules.has(schedId)) {
    throw new Error('This schedule is already running.');
  }

  const user = findUserById(sched.userId);
  if (!user || !user.is_verified) {
    throw new Error('Schedule owner account not found or unverified.');
  }

  runningSchedules.add(schedId);
  try {
    const nextRunCount = (sched.runsCompleted || 0) + (isManualTest ? 0 : 1);
    const willComplete = !isManualTest && sched.durationDays != null && (
      nextRunCount >= sched.durationDays || (sched.endDate && localDate >= sched.endDate)
    );

    const completionNote = willComplete
      ? `Your ${sched.durationDays}-day scheduled alarm "${sched.label}" has completed today. Re-enable or edit it anytime in News Monitor.`
      : '';

    const result = await runScanForUser(user, {
      newsCount: sched.newsCount,
      minScore: sched.minScore,
      lookbackHours: sched.lookbackHours,
      autoEmail: sched.autoEmail,
      autoSheet: sched.autoSheet,
      category: sched.category,
      customKeywords: sched.customKeywords,
      scheduleLabel: sched.label,
      completionNote
    });

    const parts = [`${result.acceptedCount} news`];
    if (result.emailResult?.sent) parts.push('Emailed');
    if (result.sheetsSynced > 0) parts.push(`Sheet +${result.sheetsSynced}`);
    if (willComplete) parts.push('Schedule Completed');

    recordScheduleRun(schedId, {
      localDate: isManualTest ? null : localDate,
      statusText: parts.join(' • '),
      incrementRun: !isManualTest,
      disableAfterRun: willComplete
    });

    return result;
  } catch (err) {
    recordScheduleRun(schedId, {
      localDate: isManualTest ? null : localDate,
      statusText: `Error: ${err.message.slice(0, 80)}`,
      incrementRun: false,
      disableAfterRun: false
    });
    throw err;
  } finally {
    runningSchedules.delete(schedId);
  }
}

app.get('/api/schedules', requireAuth, (req, res) => {
  res.json({ schedules: listUserSchedules(req.user.id) });
});

app.post('/api/schedules', requireAuth, (req, res) => {
  try {
    const created = createUserSchedule(req.user.id, req.body || {});
    log('info', `[User ${req.user.email}] Created news alarm "${created.label}" at ${created.timeHhmm} (${created.timezone})`);
    res.json({ success: true, schedule: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/schedules/:id', requireAuth, (req, res) => {
  try {
    const updated = updateUserSchedule(req.params.id, req.user.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Schedule not found.' });
    log('info', `[User ${req.user.email}] Updated news alarm #${updated.id} (${updated.enabled ? 'ON' : 'OFF'})`);
    res.json({ success: true, schedule: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/schedules/:id', requireAuth, (req, res) => {
  const deleted = deleteUserSchedule(req.params.id, req.user.id);
  if (!deleted) return res.status(404).json({ error: 'Schedule not found.' });
  res.json({ success: true });
});

app.post('/api/schedules/:id/run', requireAuth, async (req, res) => {
  try {
    const sched = getScheduleById(req.params.id, req.user.id);
    if (!sched) return res.status(404).json({ error: 'Schedule not found.' });
    const nowParts = getLocalDateParts(new Date(), sched.timezone);
    const result = await executeScheduledAlarm(sched, nowParts.localDate, { isManualTest: true });
    res.json({ ...result, schedule: getScheduleById(sched.id, req.user.id) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

async function checkDueUserSchedules() {
  const rows = listEnabledSchedules();
  const now = new Date();

  for (const row of rows) {
    const parts = getLocalDateParts(now, row.timezone);

    // Expire schedules whose end_date has passed
    if (row.end_date && parts.localDate > row.end_date) {
      recordScheduleRun(row.id, {
        statusText: 'Completed (duration ended)',
        incrementRun: false,
        disableAfterRun: true
      });
      continue;
    }

    if (row.time_hhmm !== parts.hhmm) continue;

    if (row.days_of_week && row.days_of_week !== '*') {
      const allowedDays = row.days_of_week.split(',').map(s => s.trim());
      if (!allowedDays.includes(String(parts.weekday))) continue;
    }

    if (row.last_run_date === parts.localDate) continue;
    if (runningSchedules.has(Number(row.id))) continue;

    const sched = getScheduleById(row.id, row.user_id);
    if (!sched) continue;

    log('info', `[Alarm] Firing schedule #${sched.id} "${sched.label}" for ${row.user_email} at ${parts.hhmm} (${parts.timezone})`);
    void executeScheduledAlarm(sched, parts.localDate, { isManualTest: false }).catch(err => {
      log('warn', `[Alarm] Schedule #${sched.id} failed: ${err.message}`);
    });
  }
}

// ==========================================
// LEGACY / GLOBAL BACKGROUND FLOW (PRESERVED)
// ==========================================

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

app.all(['/api/trigger-cycle', '/api/cron'], (req, res) => {
  log('info', 'Triggering automatic news discovery cycle via API endpoint...');
  runCycle().catch(err => log('error', `Automated cycle error: ${err.message}`));
  res.json({
    success: true,
    message: 'Automated news discovery & Google Sheets sync cycle launched in background.'
  });
});

async function runVerifiedUserDigests() {
  const users = listVerifiedUsers();
  for (const user of users) {
    const prefs = getUserPreferences(user.id);
    if (!prefs.autoEmail && !prefs.autoSheet) continue;
    try {
      await runScanForUser(user);
    } catch (err) {
      log('warn', `[Cron] Skipped digest for ${user.email}: ${err.message}`);
    }
  }
}

app.listen(PORT, '0.0.0.0', () => {
  log('info', `Intelligence Web Dashboard active at http://0.0.0.0:${PORT}`);

  const autoCronEnabled = (process.env.AUTO_CRON_ENABLED || 'true').toLowerCase() === 'true';
  if (autoCronEnabled) {
    const { cronExpression, timezone, description } = getScheduleConfig();
    cron.schedule(cronExpression, async () => {
      log('info', `Automated cron triggered (${description}). Running global & per-user sync...`);
      await runCycle();
      await runVerifiedUserDigests();
    }, { timezone });
    log('info', `Automated background bot active inside server. Schedule: ${description}`);

    // Minute-precision ticker for per-user scheduled news alarms
    cron.schedule('* * * * *', () => {
      void checkDueUserSchedules();
    });
    log('info', 'Per-user alarm scheduler active (checking every minute).');

    if ((process.env.RUN_ON_START || 'true').toLowerCase() === 'true') {
      log('info', 'RUN_ON_START is true: queueing first automatic discovery cycle in 5 seconds...');
      setTimeout(() => {
        void runCycle();
      }, 5000);
    }
  }
});
