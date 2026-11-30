import { logger } from '../../config/logger.js';
import { maskEmail } from '../../common/utils/normalize.js';
import { buildOtpEmail, type OtpEmailBranding } from './otpEmailContent.js';
import type { OtpMessage, OtpSender } from './otpSender.js';

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

/** Brevo normally answers well under a second; do not hold the request longer than this. */
const REQUEST_TIMEOUT_MS = 10_000;

/** Upper bound on how much of a provider error body is kept in the logs. */
const MAX_ERROR_DETAIL_LENGTH = 300;

export interface BrevoEmailConfig {
  apiKey: string;
  fromAddress: string;
  fromName: string;
  branding: OtpEmailBranding;
}

/**
 * Delivers one-time codes by email through Brevo's transactional API.
 *
 * Throws on any failure (network error, timeout, non-2xx answer) so the caller
 * fails closed. There is deliberately no retry: a retried request that had in
 * fact been accepted would send the user two emails, and the caller already
 * lets the user ask for a new code. The code itself is never logged.
 */
export class BrevoEmailOtpSender implements OtpSender {
  readonly usesStaticCode = false;

  constructor(private readonly config: BrevoEmailConfig) {}

  async send(message: OtpMessage): Promise<void> {
    if (message.channel !== 'email') {
      throw new Error(`Brevo email provider cannot deliver to channel "${message.channel}"`);
    }

    const content = buildOtpEmail({
      code: message.code,
      purpose: message.purpose,
      ttlSeconds: message.ttlSeconds,
      branding: this.config.branding,
    });

    const response = await fetch(BREVO_SEND_URL, {
      method: 'POST',
      headers: {
        'api-key': this.config.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: this.config.fromName, email: this.config.fromAddress },
        to: [{ email: message.destination }],
        subject: content.subject,
        htmlContent: content.html,
        textContent: content.text,
        tags: ['otp', message.purpose],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      // Brevo's error body is `{ code, message }`; it never echoes the email content.
      const detail = (await response.text().catch(() => '')).slice(0, MAX_ERROR_DETAIL_LENGTH);
      throw new Error(`Brevo rejected the email (HTTP ${response.status}): ${detail}`);
    }

    const body = (await response.json().catch(() => null)) as { messageId?: unknown } | null;
    logger.info(
      {
        channel: message.channel,
        destination: maskEmail(message.destination),
        purpose: message.purpose,
        providerMessageId: typeof body?.messageId === 'string' ? body.messageId : undefined,
      },
      'OTP email accepted by Brevo',
    );
  }
}
