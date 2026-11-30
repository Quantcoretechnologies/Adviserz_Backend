import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { maskEmail, maskPhone } from '../../common/utils/normalize.js';
import type { VerificationChannel, VerificationPurpose } from '../../models/enums.js';
import { BrevoEmailOtpSender } from './brevoEmailOtpSender.js';

export interface OtpMessage {
  channel: VerificationChannel;
  destination: string;
  code: string;
  purpose: VerificationPurpose;
  ttlSeconds: number;
}

/**
 * A delivery provider for one-time codes. Implementations must throw on
 * delivery failure so the caller can fail closed (no OTP is recorded that the
 * user never received).
 */
export interface OtpSender {
  /** True when the provider always uses STATIC_OTP_CODE instead of a random code. */
  readonly usesStaticCode: boolean;
  send(message: OtpMessage): Promise<void>;
}

/**
 * Development/test provider: nothing is delivered and the code is always
 * STATIC_OTP_CODE. Env validation forbids it in production. The code itself
 * is never logged.
 */
class StaticOtpSender implements OtpSender {
  readonly usesStaticCode = true;

  async send(message: OtpMessage): Promise<void> {
    const masked = message.channel === 'email' ? maskEmail(message.destination) : maskPhone(message.destination);
    logger.info(
      { channel: message.channel, destination: masked, purpose: message.purpose },
      'OTP dispatched via static provider (no real delivery)',
    );
  }
}

const staticSender = new StaticOtpSender();

/** Built on first use so processes that never send email need no Brevo configuration. */
let brevoEmailSender: BrevoEmailOtpSender | undefined;

function getBrevoEmailSender(): BrevoEmailOtpSender {
  if (!brevoEmailSender) {
    // Env validation guarantees both values whenever EMAIL_PROVIDER=brevo.
    if (!env.BREVO_API_KEY || !env.EMAIL_FROM_ADDRESS) {
      throw new Error('Brevo email provider is not configured');
    }
    brevoEmailSender = new BrevoEmailOtpSender({
      apiKey: env.BREVO_API_KEY,
      fromAddress: env.EMAIL_FROM_ADDRESS,
      fromName: env.EMAIL_FROM_NAME,
      branding: { logoUrl: env.EMAIL_LOGO_URL, supportAddress: env.EMAIL_SUPPORT_ADDRESS },
    });
  }
  return brevoEmailSender;
}

/**
 * Per-channel replacement used by the automated test suite to simulate
 * provider behaviour (e.g. outages). Unset in normal operation.
 */
const overrides = new Map<VerificationChannel, OtpSender>();

export function overrideOtpSender(channel: VerificationChannel, sender: OtpSender | null): void {
  if (sender) overrides.set(channel, sender);
  else overrides.delete(channel);
}

/**
 * Resolve the provider for a channel from configuration. Add further real
 * providers (e.g. an SMS gateway) here behind the same interface.
 */
export function getOtpSender(channel: VerificationChannel): OtpSender {
  const override = overrides.get(channel);
  if (override) return override;

  const provider = channel === 'email' ? env.EMAIL_PROVIDER : env.SMS_PROVIDER;
  switch (provider) {
    case 'static':
      return staticSender;
    case 'brevo':
      return getBrevoEmailSender();
    default: {
      const exhaustive: never = provider;
      throw new Error(`Unsupported OTP provider: ${String(exhaustive)}`);
    }
  }
}
