import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import axios from 'axios';
import { google } from 'googleapis';
import { log } from './utils.js';
import { getSystemSetting, setSystemSetting } from './db.js';

function getBotMailTokens() {
  return getSystemSetting('bot_mail_tokens');
}

export function isGmailApiMailerConfigured() {
  const tokens = getBotMailTokens();
  return Boolean(
    tokens &&
    (tokens.access_token || tokens.refresh_token) &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET
  );
}

export function isMailerConfigured() {
  return Boolean(
    process.env.BREVO_API_KEY ||
    process.env.MAIL_WEBHOOK_URL ||
    isGmailApiMailerConfigured() ||
    (process.env.SMTP_USER && process.env.SMTP_PASS)
  );
}

function createTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatSubjectHeader(subject = '') {
  const clean = String(subject).replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function wrapBase64(str = '') {
  return String(str).match(/.{1,76}/g)?.join('\r\n') || '';
}

export function buildRawMimeEmail({ from, to, subject, text, html, replyTo }) {
  const boundary = `nm_${crypto.randomBytes(8).toString('hex')}`;
  const emailMatch = String(from).match(/<([^>]+)>/);
  const senderAddr = emailMatch ? emailMatch[1] : String(from).trim();
  const domain = senderAddr.includes('@') ? senderAddr.split('@')[1] : 'gmail.com';

  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    `From: ${from}`,
    `Reply-To: ${replyTo || from}`,
    `To: ${to}`,
    `Subject: ${formatSubjectHeader(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ];

  const textB64 = wrapBase64(Buffer.from(String(text || ''), 'utf8').toString('base64'));
  const htmlB64 = wrapBase64(Buffer.from(String(html || ''), 'utf8').toString('base64'));

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    textB64,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    htmlB64,
    `--${boundary}--`
  ];

  return Buffer.from([...headers, '', ...body].join('\r\n'), 'utf8').toString('base64url');
}

async function sendViaGmailApi({ fromEmail, to, subject, text, html }) {
  const tokens = getBotMailTokens();
  if (!tokens || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Gmail API mailer not connected');
  }

  const auth = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || undefined
  );
  auth.setCredentials(tokens);
  auth.on('tokens', (newTokens) => {
    const prev = getSystemSetting('bot_mail_tokens') || {};
    setSystemSetting('bot_mail_tokens', {
      ...prev,
      ...newTokens,
      refresh_token: newTokens.refresh_token || prev.refresh_token
    });
  });

  const gmail = google.gmail({ version: 'v1', auth });
  const raw = buildRawMimeEmail({
    from: `"News Monitor" <${fromEmail}>`,
    to,
    subject,
    text,
    html
  });

  await gmail.users.messages.send({
    userId: 'me',
    requestBody: { raw }
  });
}

async function sendViaBrevo({ fromEmail, to, subject, text, html }) {
  await axios.post('https://api.brevo.com/v3/smtp/email', {
    sender: { name: 'News Monitor', email: fromEmail },
    to: [{ email: to }],
    subject,
    textContent: text,
    htmlContent: html
  }, {
    timeout: 12000,
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json'
    }
  });
}

async function sendViaWebhook({ fromEmail, to, subject, text, html }) {
  await axios.post(process.env.MAIL_WEBHOOK_URL, {
    from: fromEmail,
    to,
    subject,
    text,
    html,
    secret: process.env.MAIL_WEBHOOK_SECRET || ''
  }, {
    timeout: 12000,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function deliverEmail({ to, subject, text, html }) {
  const fromEmail = process.env.SMTP_FROM || process.env.SMTP_USER || 'newsmonitor.isoftnix@gmail.com';
  const errors = [];

  // 1. HTTPS transports first (never blocked on Render Free tier!)
  if (process.env.BREVO_API_KEY) {
    try {
      await sendViaBrevo({ fromEmail, to, subject, text, html });
      return { sent: true, transport: 'brevo' };
    } catch (err) {
      errors.push(`Brevo: ${err.response?.data?.message || err.message}`);
    }
  }

  if (process.env.MAIL_WEBHOOK_URL) {
    try {
      await sendViaWebhook({ fromEmail, to, subject, text, html });
      return { sent: true, transport: 'webhook' };
    } catch (err) {
      errors.push(`Webhook: ${err.message}`);
    }
  }

  if (isGmailApiMailerConfigured()) {
    try {
      await sendViaGmailApi({ fromEmail, to, subject, text, html });
      return { sent: true, transport: 'gmail_api' };
    } catch (err) {
      errors.push(`Gmail API: ${err.response?.data?.error?.message || err.message}`);
    }
  }

  // 2. Traditional SMTP fallback (works locally & on Render Paid plans)
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    try {
      const transporter = createTransporter();
      await transporter.sendMail({
        from: `"News Monitor" <${fromEmail}>`,
        to,
        subject,
        text,
        html
      });
      return { sent: true, transport: 'smtp' };
    } catch (err) {
      const isTimeout = err.code === 'ETIMEDOUT' || /timeout/i.test(err.message);
      const hint = isTimeout
        ? 'SMTP port blocked on Render Free tier — visit /auth/google-bot as admin or set BREVO_API_KEY for HTTPS email delivery'
        : err.message;
      errors.push(`SMTP: ${hint}`);
    }
  }

  throw new Error(errors.join(' | ') || 'No email transport configured.');
}

export async function sendOtpEmail(toEmail, otpCode, userName = '') {
  if (!isMailerConfigured()) {
    log('warn', `[Mailer] No email transport configured. Verification OTP for ${toEmail}: ${otpCode}`);
    return {
      sent: false,
      simulated: true,
      devOtp: process.env.NODE_ENV === 'production' ? undefined : otpCode,
      reason: 'Email transport not configured in .env'
    };
  }

  const displayName = escapeHtml(userName || toEmail.split('@')[0]);
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Verification Code</title></head>
<body style="margin:0;padding:16px;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <div style="max-width:520px;margin:0 auto;padding:24px;border:1px solid #E2E8F0;border-radius:10px;background:#FFFFFF;">
    <h2 style="margin:0 0 8px 0;font-size:20px;">Verify your News Monitor account</h2>
    <p style="margin:0 0 18px 0;color:#475569;font-size:14px;">Hi ${displayName}, enter this verification code to activate your personal news monitor:</p>
    <div style="background:#F1F5F9;border-radius:8px;padding:16px;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#0F172A;margin-bottom:18px;">
      ${escapeHtml(otpCode)}
    </div>
    <p style="margin:0;color:#64748B;font-size:12px;">This code expires in 15 minutes. Sent to ${escapeHtml(toEmail)} upon account registration.</p>
  </div>
</body>
</html>`;

  const result = await deliverEmail({
    to: toEmail,
    subject: `${otpCode} is your News Monitor verification code`,
    text: `Your News Monitor verification code is ${otpCode}. It expires in 15 minutes.`,
    html
  });

  log('info', `[Mailer] Sent OTP verification email to ${toEmail} via ${result.transport}`);
  return { sent: true, simulated: false, transport: result.transport };
}

export async function sendNewsDigestEmail(toEmail, userName, items, sheetUrl = null, options = {}) {
  if (!items || items.length === 0) {
    return { sent: false, skipped: true, reason: 'No articles to email' };
  }

  if (!isMailerConfigured()) {
    log('warn', `[Mailer] No email transport configured. Would have emailed ${items.length} articles to ${toEmail}.`);
    return {
      sent: false,
      simulated: true,
      reason: 'Email transport not configured'
    };
  }

  const displayName = escapeHtml(userName || toEmail.split('@')[0]);
  const scheduleLabel = options?.scheduleLabel ? String(options.scheduleLabel).trim() : '';
  const completionNote = options?.completionNote ? String(options.completionNote).trim() : '';

  const rowsHtml = items.map((item, idx) => {
    const a = item.article || item;
    const e = item.evaluation || {};
    const score = e.score ?? 0;
    const dealBadge = e.dealValue && e.dealValue !== 'Not reported'
      ? `<span style="display:inline-block;background:#FEF3C7;color:#92400E;padding:2px 8px;border-radius:4px;font-size:12px;margin-right:6px;">Value: ${escapeHtml(e.dealValue)}</span>`
      : '';
    const companyBadge = e.companies && e.companies !== 'Unknown'
      ? `<span style="display:inline-block;background:#F1F5F9;color:#334155;padding:2px 8px;border-radius:4px;font-size:12px;margin-right:6px;">${escapeHtml(e.companies)}</span>`
      : '';

    return `
      <div style="padding: 16px 0; border-bottom: 1px solid #E2E8F0;">
        <div style="font-size: 12px; color: #64748B; margin-bottom: 4px;">
          #${idx + 1} • ${escapeHtml(a.source || 'News Source')} • Score: <strong style="color:#16A34A;">${score}/100</strong>
        </div>
        <a href="${escapeHtml(a.url)}" style="font-size: 16px; font-weight: 600; color: #1D4ED8; text-decoration: none; line-height: 1.4;">
          ${escapeHtml(a.title)}
        </a>
        <p style="margin: 8px 0; font-size: 14px; color: #334155; line-height: 1.5;">
          ${escapeHtml(e.summary || a.description || '')}
        </p>
        <div style="margin-top: 6px;">
          <span style="display:inline-block;background:#EFF6FF;color:#2563EB;padding:2px 8px;border-radius:4px;font-size:12px;margin-right:6px;">${escapeHtml(e.category || a.categoryHint || 'Industry')}</span>
          ${dealBadge}
          ${companyBadge}
        </div>
      </div>
    `;
  }).join('');

  const sheetCta = sheetUrl
    ? `<a href="${escapeHtml(sheetUrl)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:13px;font-weight:600;margin-top:12px;">Open Your Google Sheet</a>`
    : '';

  const scheduleBanner = scheduleLabel
    ? `<div style="display:inline-block;background:#EEF2FF;color:#3730A3;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;margin-bottom:10px;">Scheduled Alert: ${escapeHtml(scheduleLabel)}</div>`
    : '';

  const completionBanner = completionNote
    ? `<div style="margin-top:14px;padding:10px 12px;border-radius:6px;background:#FEF3C7;color:#92400E;font-size:12px;">${escapeHtml(completionNote)}</div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>News Monitor Updates</title></head>
<body style="margin:0;padding:16px;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <div style="max-width:640px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:24px;">
    ${scheduleBanner}
    <h2 style="margin:0 0 6px 0;font-size:20px;">Your News Updates (${items.length})</h2>
    <p style="margin:0 0 12px 0;color:#475569;font-size:14px;">Hi ${displayName}, here are the ${items.length} news update${items.length === 1 ? '' : 's'} matching your News Monitor keywords.</p>
    ${sheetCta}
    <div style="margin-top:18px;border-top:1px solid #E2E8F0;">
      ${rowsHtml}
    </div>
    ${completionBanner}
    <p style="margin:18px 0 0 0;font-size:12px;color:#64748B;">Sent to ${escapeHtml(toEmail)} because news alerts are enabled on your News Monitor account.</p>
  </div>
</body>
</html>`;

  const dateTag = new Date().toISOString().slice(0, 10);
  const subjectTitle = scheduleLabel
    ? `${scheduleLabel} - ${items.length} News Update${items.length === 1 ? '' : 's'} (${dateTag})`
    : `News Monitor: ${items.length} Update${items.length === 1 ? '' : 's'} (${dateTag})`;

  const textBody = [
    `Hi ${userName || toEmail.split('@')[0]},`,
    '',
    `Here are your ${items.length} news updates (${dateTag}):`,
    '',
    ...items.map((item, i) => {
      const a = item.article || item;
      const e = item.evaluation || {};
      return `${i + 1}. ${a.title} (Score: ${e.score ?? 0}/100 | ${a.source || 'News'})\n${e.summary || ''}\nLink: ${a.url}\n`;
    }),
    sheetUrl ? `Your Google Sheet: ${sheetUrl}` : ''
  ].filter(Boolean).join('\n');

  const result = await deliverEmail({
    to: toEmail,
    subject: subjectTitle,
    text: textBody,
    html
  });

  log('info', `[Mailer] Sent ${items.length} news articles to ${toEmail} via ${result.transport}`);
  return { sent: true, simulated: false, transport: result.transport };
}
