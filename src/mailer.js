import nodemailer from 'nodemailer';
import { log } from './utils.js';

export function isMailerConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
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

export async function sendOtpEmail(toEmail, otpCode, userName = '') {
  if (!isMailerConfigured()) {
    log('warn', `[Mailer] SMTP_USER/SMTP_PASS not set. Verification OTP for ${toEmail}: ${otpCode}`);
    return {
      sent: false,
      simulated: true,
      devOtp: process.env.NODE_ENV === 'production' ? undefined : otpCode,
      reason: 'SMTP_USER/SMTP_PASS not configured in .env'
    };
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  const transporter = createTransporter();
  const displayName = escapeHtml(userName || toEmail.split('@')[0]);

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #E2E8F0; border-radius: 10px; background: #FFFFFF; color: #0F172A;">
      <h2 style="margin: 0 0 8px 0; font-size: 20px;">Verify your News Monitor account</h2>
      <p style="margin: 0 0 18px 0; color: #475569; font-size: 14px;">Hi ${displayName}, enter this verification code to activate your personal news monitor:</p>
      <div style="background: #F1F5F9; border-radius: 8px; padding: 16px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #0F172A; margin-bottom: 18px;">
        ${escapeHtml(otpCode)}
      </div>
      <p style="margin: 0; color: #64748B; font-size: 12px;">This code expires in 15 minutes. If you did not request this, you can safely ignore this email.</p>
    </div>
  `;

  await transporter.sendMail({
    from: `"News Monitor" <${from}>`,
    to: toEmail,
    subject: `${otpCode} is your News Monitor verification code`,
    text: `Your News Monitor verification code is ${otpCode}. It expires in 15 minutes.`,
    html
  });

  log('info', `[Mailer] Sent OTP verification email to ${toEmail}`);
  return { sent: true, simulated: false };
}

export async function sendNewsDigestEmail(toEmail, userName, items, sheetUrl = null, options = {}) {
  if (!items || items.length === 0) {
    return { sent: false, skipped: true, reason: 'No articles to email' };
  }

  if (!isMailerConfigured()) {
    log('warn', `[Mailer] SMTP_USER/SMTP_PASS not set. Would have emailed ${items.length} articles to ${toEmail}.`);
    return {
      sent: false,
      simulated: true,
      reason: 'SMTP_USER/SMTP_PASS not configured in .env'
    };
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  const transporter = createTransporter();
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

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 24px; background: #F8FAFC; color: #0F172A;">
      <div style="background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 10px; padding: 24px;">
        ${scheduleBanner}
        <h2 style="margin: 0 0 6px 0; font-size: 20px;">Latest News Intelligence (${items.length})</h2>
        <p style="margin: 0 0 12px 0; color: #475569; font-size: 14px;">Hi ${displayName}, here are the top ${items.length} news updates matching your parameters.</p>
        ${sheetCta}
        <div style="margin-top: 18px; border-top: 1px solid #E2E8F0;">
          ${rowsHtml}
        </div>
        ${completionBanner}
        <p style="margin: 18px 0 0 0; font-size: 12px; color: #64748B;">Sent automatically by News Monitor.</p>
      </div>
    </div>
  `;

  const subjectPrefix = scheduleLabel ? `[${scheduleLabel}] ` : 'News Monitor: ';

  await transporter.sendMail({
    from: `"News Monitor" <${from}>`,
    to: toEmail,
    subject: `${subjectPrefix}${items.length} Latest Industry Update${items.length === 1 ? '' : 's'}`,
    text: items.map((item, i) => {
      const a = item.article || item;
      const e = item.evaluation || {};
      return `${i + 1}. [${e.score ?? 0}/100] ${a.title}\n${e.summary || ''}\n${a.url}\n`;
    }).join('\n'),
    html
  });

  log('info', `[Mailer] Sent ${items.length} news articles to ${toEmail}`);
  return { sent: true, simulated: false };
}
