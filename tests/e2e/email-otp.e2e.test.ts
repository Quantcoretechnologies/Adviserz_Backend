/**
 * Email OTP delivery through Brevo — end-to-end suite.
 *
 * Runs the real application with the real Brevo provider class; only the
 * outgoing HTTPS call to api.brevo.com is intercepted, so nothing is sent.
 * Covers the request Brevo receives, random codes, provider failures and the
 * evened-out response time of password reset.
 *
 *   npm run test:e2e
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { QueryTypes } from 'sequelize';
import { createClient, sleep, type ApiResponse } from './client.js';
import {
  startTestEnvironment,
  TEST_OTP_COOLDOWN_SECONDS,
  TEST_UNIFORM_RESPONSE_MS,
  type TestEnvironment,
} from './harness.js';

function check(condition: unknown, label: string, detail?: unknown): void {
  assert.ok(condition, detail === undefined ? label : `${label}\n  -> ${JSON.stringify(detail).slice(0, 800)}`);
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const API_KEY = 'test-brevo-key';
const FROM = { name: 'Adviserz', email: 'no-reply@adviserz.test' };
const LOGO_URL = 'https://adviserz.test/logo.png';
/** Timers may fire a few milliseconds early relative to the client's clock. */
const TIMER_TOLERANCE_MS = 20;

interface BrevoCall {
  url: string;
  headers: Record<string, string>;
  payload: any;
}

let envHandle: TestEnvironment;
let call: ReturnType<typeof createClient>;
let buildOtpEmail: typeof import('../../src/modules/notifications/otpEmailContent.js').buildOtpEmail;

const realFetch = globalThis.fetch;
let brevoCalls: BrevoCall[] = [];
/** Status the fake Brevo answers with; 201 is its success code. */
let brevoStatus = 201;

const unique = Date.now().toString().slice(-6);
const member = { fullName: 'Brevo Member', email: `brevo.member.${unique}@example.com`, password: 'Str0ng!Pass' };

async function count(sql: string, replacements: Record<string, unknown>): Promise<number> {
  const [row] = await envHandle.sequelize.query<{ n: number }>(sql, { type: QueryTypes.SELECT, replacements });
  return row?.n ?? 0;
}

function codeIn(callMade: BrevoCall | undefined): string {
  const match = /Your verification code: (\d{6})/.exec(String(callMade?.payload?.textContent ?? ''));
  assert.ok(match?.[1], 'the email text carries a 6-digit code');
  return match[1];
}

const wrongCodeFor = (code: string): string => (code === '000000' ? '111111' : '000000');

async function timed(request: () => Promise<ApiResponse>): Promise<{ response: ApiResponse; ms: number }> {
  const startedAt = performance.now();
  const response = await request();
  return { response, ms: performance.now() - startedAt };
}

const forgot = (email: string): Promise<ApiResponse> => call('POST', '/auth/password/forgot', { body: { email } });

/** Everything a caller can observe except the random id and timestamps. */
const shape = (response: ApiResponse): string =>
  JSON.stringify([response.status, response.json.message, Object.keys(response.json.data ?? {}).sort(), response.json.data?.channel]);

describe('Email OTP through Brevo (end-to-end)', { concurrency: false }, () => {
  before(async () => {
    envHandle = await startTestEnvironment();
    call = createClient(envHandle.apiUrl);

    const { BrevoEmailOtpSender } = await import('../../src/modules/notifications/brevoEmailOtpSender.js');
    ({ buildOtpEmail } = await import('../../src/modules/notifications/otpEmailContent.js'));

    // Requests to the application pass through; only Brevo is intercepted.
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith('https://api.brevo.com/')) return realFetch(input, init);
      brevoCalls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        payload: JSON.parse(String(init?.body)),
      });
      return brevoStatus === 201
        ? new Response(JSON.stringify({ messageId: '<e2e@smtp-relay.test>' }), { status: 201 })
        : new Response(JSON.stringify({ code: 'unauthorized', message: 'Key not found' }), { status: brevoStatus });
    }) as typeof fetch;

    envHandle.overrideOtpSender(
      'email',
      new BrevoEmailOtpSender({
        apiKey: API_KEY,
        fromAddress: FROM.email,
        fromName: FROM.name,
        branding: { logoUrl: LOGO_URL },
      }),
    );
  });

  after(async () => {
    globalThis.fetch = realFetch;
    envHandle?.overrideOtpSender('email', null);
    await envHandle?.close();
  });

  it('emails a random code through Brevo and accepts only that code', async () => {
    brevoCalls = [];
    const sent = await call('POST', '/auth/register/email/send-otp', { body: { email: member.email } });
    check(sent.status === 200, 'code requested', sent.json);
    check(brevoCalls.length === 1, 'exactly one email handed to Brevo', brevoCalls.length);

    const [mail] = brevoCalls;
    check(mail?.url === BREVO_URL, 'transactional email endpoint used', mail?.url);
    check(mail?.headers['api-key'] === API_KEY, 'API key sent in the api-key header');
    assert.deepEqual(mail?.payload.sender, FROM);
    assert.deepEqual(mail?.payload.to, [{ email: member.email }]);
    check(mail?.payload.subject === 'Verify your email for Adviserz', 'registration subject', mail?.payload.subject);
    assert.deepEqual(mail?.payload.tags, ['otp', 'registration']);

    const code = codeIn(mail);
    check(String(mail?.payload.htmlContent).includes(code), 'HTML part carries the same code');
    check(String(mail?.payload.htmlContent).includes(`<img src="${LOGO_URL}"`), 'logo shown in the header');
    check(!JSON.stringify(sent.json).includes(code), 'the code is never returned by the API');

    const wrong = await call('POST', '/auth/register/verify-otp', {
      body: { verificationId: sent.json.data.verificationId, otp: wrongCodeFor(code) },
    });
    check(wrong.status === 400 && wrong.json.code === 'OTP_INVALID', 'another code is rejected', wrong.json);

    const verified = await call('POST', '/auth/register/verify-otp', {
      body: { verificationId: sent.json.data.verificationId, otp: code },
    });
    check(verified.status === 200 && verified.json.data.verificationToken, 'emailed code accepted', verified.json);

    const signup = await call('POST', '/auth/mobile/signup', {
      body: {
        method: 'email',
        fullName: member.fullName,
        email: member.email,
        password: member.password,
        verificationToken: verified.json.data.verificationToken,
      },
    });
    check(signup.status === 201, 'account created with the verified email', signup.json);
  });

  it('issues a different code on every send', async () => {
    const email = `brevo.random.${unique}@example.com`;
    const codes = new Set<string>();
    for (let send = 0; send < 3; send += 1) {
      if (send > 0) await sleep(TEST_OTP_COOLDOWN_SECONDS * 1000 + 200);
      brevoCalls = [];
      const sent = await call('POST', '/auth/register/email/send-otp', { body: { email } });
      check(sent.status === 200, `send ${send + 1} accepted`, sent.json);
      codes.add(codeIn(brevoCalls[0]));
    }
    // Three independent 6-digit codes coincide about once in 300,000 runs.
    check(codes.size > 1, 'codes are not a fixed value', [...codes]);
  });

  it('reports a rejected email and leaves no request behind', async () => {
    const email = `brevo.rejected.${unique}@example.com`;
    brevoStatus = 401;
    try {
      const failed = await call('POST', '/auth/register/email/send-otp', { body: { email } });
      check(failed.status === 502 && failed.json.code === 'OTP_DELIVERY_FAILED', 'delivery failure surfaced', failed.json);
      check(!JSON.stringify(failed.json).includes(API_KEY), 'the API key never reaches the client');
    } finally {
      brevoStatus = 201;
    }
    const stored = await count('SELECT COUNT(*)::int AS n FROM verification_requests WHERE destination = :email', { email });
    check(stored === 0, 'undelivered request removed', stored);

    const retry = await call('POST', '/auth/register/email/send-otp', { body: { email } });
    check(retry.status === 200, 'immediate retry not blocked by cooldown', retry.json);
  });

  it('evens out password reset response time for registered and unknown emails', async () => {
    const floor = TEST_UNIFORM_RESPONSE_MS - TIMER_TOLERANCE_MS;
    const ghostEmail = `brevo.ghost.${unique}@example.com`;

    brevoCalls = [];
    const real = await timed(() => forgot(member.email));
    check(real.response.status === 200, 'registered email accepted', real.response.json);
    check(brevoCalls.length === 1, 'reset email handed to Brevo', brevoCalls.length);
    check(brevoCalls[0]?.payload.subject === 'Reset your Adviserz password', 'reset subject', brevoCalls[0]?.payload.subject);

    const ghost = await timed(() => forgot(ghostEmail));
    check(brevoCalls.length === 1, 'nothing sent for an unknown email', brevoCalls.length);

    const throttled = await timed(() => forgot(member.email)); // inside the resend cooldown
    check(brevoCalls.length === 1, 'nothing sent while throttled', brevoCalls.length);

    check(new Set([real, ghost, throttled].map((entry) => shape(entry.response))).size === 1, 'identical responses',
      [real, ghost, throttled].map((entry) => shape(entry.response)));
    for (const [label, entry] of [['registered', real], ['unknown', ghost], ['throttled', throttled]] as const) {
      check(entry.ms >= floor, `${label} request held for the response window`, Math.round(entry.ms));
    }

    // A provider outage is masked and held for the same window.
    await sleep(TEST_OTP_COOLDOWN_SECONDS * 1000 + 200);
    brevoStatus = 401;
    let outage: Awaited<ReturnType<typeof timed>>;
    try {
      outage = await timed(() => forgot(member.email));
    } finally {
      brevoStatus = 201;
    }
    check(shape(outage.response) === shape(ghost.response), 'provider outage masked', outage.response.json);
    check(outage.ms >= floor, 'outage held for the response window', Math.round(outage.ms));

    // The reset code that was emailed works end to end.
    await sleep(TEST_OTP_COOLDOWN_SECONDS * 1000 + 200);
    brevoCalls = [];
    const resend = await forgot(member.email);
    const verified = await call('POST', '/auth/password/verify-otp', {
      body: { verificationId: resend.json.data.verificationId, otp: codeIn(brevoCalls[0]) },
    });
    check(verified.status === 200 && verified.json.data.resetToken, 'emailed reset code accepted', verified.json);
  });

  it('adds no delay with the static provider', async () => {
    envHandle.overrideOtpSender('email', null);
    try {
      const ghost = await timed(() => forgot(`brevo.static.${unique}@example.com`));
      check(ghost.response.status === 200, 'request accepted', ghost.response.json);
      check(ghost.ms < TEST_UNIFORM_RESPONSE_MS, 'static provider answers without the response window', Math.round(ghost.ms));
    } finally {
      const { BrevoEmailOtpSender } = await import('../../src/modules/notifications/brevoEmailOtpSender.js');
      envHandle.overrideOtpSender(
        'email',
        new BrevoEmailOtpSender({ apiKey: API_KEY, fromAddress: FROM.email, fromName: FROM.name, branding: {} }),
      );
    }
  });

  it('builds a complete email for every purpose', () => {
    const subjects = {
      registration: 'Verify your email for Adviserz',
      login: 'Your Adviserz sign-in code',
      password_reset: 'Reset your Adviserz password',
      contact_verification: 'Verify your email for Adviserz',
    } as const;

    for (const purpose of Object.keys(subjects) as (keyof typeof subjects)[]) {
      const mail = buildOtpEmail({ code: '482913', purpose, ttlSeconds: 300, year: 2026 });
      check(mail.subject === subjects[purpose], `${purpose} subject`, mail.subject);
      check(mail.text.includes('482913') && mail.html.includes('482913'), `${purpose} carries the code`);
      check(mail.text.includes('valid for 5 minutes'), `${purpose} states the validity`);
      check(mail.text.includes('© 2026 Quantcore Technologies Private Limited'), `${purpose} footer`);
    }

    const plain = buildOtpEmail({ code: '482913', purpose: 'login', ttlSeconds: 60 });
    check(plain.text.includes('valid for 1 minute '), 'singular minute');
    check(!plain.html.includes('<img') && plain.html.includes('>ADVISERZ</span>'), 'text wordmark without a logo URL');
    check(!plain.html.includes('Need help?'), 'no help line without a support address');

    const branded = buildOtpEmail({
      code: '482913',
      purpose: 'login',
      ttlSeconds: 300,
      branding: { logoUrl: 'https://x.test/a.png?"><script>', supportAddress: 'help@adviserz.test' },
    });
    check(branded.html.includes('mailto:help@adviserz.test'), 'help line with a support address');
    check(!branded.html.includes('"><script>'), 'configuration values are HTML-escaped');
  });
});
