import type { VerificationPurpose } from '../../models/enums.js';

export interface OtpEmailContent {
  subject: string;
  text: string;
  html: string;
}

/** Optional branding supplied from configuration. */
export interface OtpEmailBranding {
  /** Public HTTPS URL of the logo (PNG, drawn for a black background). Text wordmark is used when absent. */
  logoUrl?: string | undefined;
  /** Address shown in the "Need help?" line. The line is left out when absent. */
  supportAddress?: string | undefined;
}

interface PurposeCopy {
  subject: string;
  heading: string;
  /** One sentence telling the reader what the code is for. */
  intro: string;
  /** What it means if the reader did not ask for this code. */
  notRequested: string;
}

const COPY: Record<VerificationPurpose, PurposeCopy> = {
  registration: {
    subject: 'Verify your email for Adviserz',
    heading: 'Verify your email address',
    intro: 'Thank you for signing up. Enter this code to verify your email address and finish creating your Adviserz account.',
    notRequested:
      'If you did not try to create an Adviserz account, you can ignore this email. No account will be created without this code.',
  },
  login: {
    subject: 'Your Adviserz sign-in code',
    heading: 'Your sign-in code',
    intro: 'Enter this code to sign in to your Adviserz account.',
    notRequested:
      'If you did not try to sign in, you can ignore this email. Nobody can sign in to your account without this code.',
  },
  password_reset: {
    subject: 'Reset your Adviserz password',
    heading: 'Reset your password',
    intro: 'We received a request to reset the password of your Adviserz account. Enter this code to choose a new password.',
    notRequested:
      'If you did not ask to reset your password, you can ignore this email. Your password will stay the same.',
  },
  contact_verification: {
    subject: 'Verify your email for Adviserz',
    heading: 'Verify your email address',
    intro: 'Enter this code to verify your email address on Adviserz.',
    notRequested: 'If you did not request this code, you can ignore this email.',
  },
};

// Tagline and disclaimer as published on https://adviserz.in; the legal name
// is the registered spelling confirmed by the company.
const BRAND_NAME = 'Adviserz';
const BRAND_TAGLINE = 'AI + Quant Financial Intelligence';
const LEGAL_ENTITY = 'Quantcore Technologies Private Limited';
const WEBSITE_URL = 'https://adviserz.in';
const WEBSITE_LABEL = 'adviserz.in';
const DISCLAIMER = 'Informational purposes only; not investment advice.';

const SECURITY_NOTE = 'Never share this code with anyone. Adviserz staff will never ask you for it.';
const AUTOMATED_NOTE = 'This is an automated message. Replies to this address are not monitored.';

// Colours from the Adviserz design tokens (adviserz_fe/src/app/globals.css).
const COLOR = {
  page: '#f6f6f6',
  card: '#ffffff',
  header: '#000000',
  text: '#343434',
  muted: '#4f4f4f',
  subtle: '#7b7b7b',
  border: '#dfdfdf',
  primary: '#115dee',
} as const;

const FONT = "Inter,'Segoe UI',Arial,Helvetica,sans-serif";

function validityLabel(ttlSeconds: number): string {
  const minutes = Math.max(1, Math.floor(ttlSeconds / 60));
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function headerHtml(logoUrl: string | undefined): string {
  if (logoUrl) {
    // Explicit size keeps the layout stable while images are blocked; the alt text then acts as the wordmark.
    return `<img src="${escapeHtml(logoUrl)}" width="116" height="32" alt="${BRAND_NAME}" style="display:block;border:0;outline:none;height:32px;width:116px;color:#ffffff;font-family:${FONT};font-size:20px;font-weight:bold;letter-spacing:2px;">`;
  }
  return `<span style="color:#ffffff;font-family:${FONT};font-size:20px;font-weight:bold;letter-spacing:2px;">${BRAND_NAME.toUpperCase()}</span>`;
}

/**
 * The email carrying a one-time code.
 *
 * Built with tables and inline styles because email clients ignore most
 * modern CSS. Configuration values are HTML-escaped; everything else is
 * server-produced (a numeric code and the fixed copy above).
 */
export function buildOtpEmail(params: {
  code: string;
  purpose: VerificationPurpose;
  ttlSeconds: number;
  branding?: OtpEmailBranding;
  /** Injectable for tests; defaults to the current year. */
  year?: number;
}): OtpEmailContent {
  const copy = COPY[params.purpose];
  const validity = validityLabel(params.ttlSeconds);
  const expiry = `This code is valid for ${validity} and can be used only once.`;
  const support = params.branding?.supportAddress;
  const year = params.year ?? new Date().getFullYear();
  const copyright = `© ${year} ${LEGAL_ENTITY}. All rights reserved.`;

  const text = [
    copy.heading,
    '',
    'Hello,',
    '',
    copy.intro,
    '',
    `Your verification code: ${params.code}`,
    '',
    expiry,
    SECURITY_NOTE,
    '',
    copy.notRequested,
    '',
    '--',
    `${BRAND_NAME} — ${BRAND_TAGLINE}`,
    DISCLAIMER,
    ...(support ? [`Need help? Write to ${support}`] : []),
    AUTOMATED_NOTE,
    WEBSITE_URL,
    copyright,
  ].join('\n');

  const supportHtml = support
    ? `Need help? Write to <a href="mailto:${escapeHtml(support)}" style="color:${COLOR.primary};text-decoration:none;">${escapeHtml(support)}</a>.<br>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${copy.subject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:${COLOR.page};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Your verification code is inside. It is valid for ${validity}.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLOR.page};">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
            <tr>
              <td style="background-color:${COLOR.header};padding:20px 32px;border-radius:12px 12px 0 0;">${headerHtml(params.branding?.logoUrl)}</td>
            </tr>
            <tr>
              <td style="background-color:${COLOR.card};padding:32px;border-left:1px solid ${COLOR.border};border-right:1px solid ${COLOR.border};font-family:${FONT};color:${COLOR.text};">
                <h1 style="margin:0 0 20px 0;font-size:22px;line-height:30px;font-weight:bold;color:${COLOR.text};">${copy.heading}</h1>
                <p style="margin:0 0 12px 0;font-size:15px;line-height:24px;">Hello,</p>
                <p style="margin:0 0 24px 0;font-size:15px;line-height:24px;">${copy.intro}</p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="center" style="background-color:${COLOR.page};border:1px solid ${COLOR.border};border-radius:8px;padding:20px 16px;">
                      <div style="font-size:12px;line-height:18px;letter-spacing:1px;text-transform:uppercase;color:${COLOR.subtle};padding-bottom:8px;">Verification code</div>
                      <div style="font-size:34px;line-height:42px;font-weight:bold;letter-spacing:10px;color:${COLOR.primary};font-family:'Courier New',Courier,monospace;">${params.code}</div>
                    </td>
                  </tr>
                </table>
                <p style="margin:24px 0 8px 0;font-size:14px;line-height:22px;color:${COLOR.muted};">${expiry}</p>
                <p style="margin:0;font-size:14px;line-height:22px;color:${COLOR.muted};"><strong>${SECURITY_NOTE}</strong></p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="padding-top:24px;border-bottom:1px solid ${COLOR.border};font-size:0;line-height:0;">&nbsp;</td>
                  </tr>
                </table>
                <p style="margin:20px 0 6px 0;font-size:14px;line-height:22px;font-weight:bold;color:${COLOR.text};">Did not request this?</p>
                <p style="margin:0;font-size:14px;line-height:22px;color:${COLOR.muted};">${copy.notRequested}</p>
              </td>
            </tr>
            <tr>
              <td style="background-color:${COLOR.card};padding:20px 32px 24px 32px;border:1px solid ${COLOR.border};border-radius:0 0 12px 12px;font-family:${FONT};font-size:12px;line-height:19px;color:${COLOR.subtle};">
                <strong style="color:${COLOR.muted};">${BRAND_NAME}</strong> — ${BRAND_TAGLINE}<br>
                ${DISCLAIMER}<br><br>
                ${supportHtml}${AUTOMATED_NOTE}<br><br>
                <a href="${WEBSITE_URL}" style="color:${COLOR.primary};text-decoration:none;">${WEBSITE_LABEL}</a><br>
                ${copyright}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject: copy.subject, text, html };
}
