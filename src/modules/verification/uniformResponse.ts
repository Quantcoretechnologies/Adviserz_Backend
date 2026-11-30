import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { env } from '../../config/env.js';
import type { VerificationChannel } from '../../models/enums.js';
import { getOtpSender } from '../notifications/otpSender.js';

/**
 * Run `work` and hold its outcome until a random point in the configured
 * window has passed.
 *
 * Password reset and OTP sign-in answer identically whether or not the
 * account exists. With a real delivery provider that is not enough: a
 * registered account waits for the provider's network call while an unknown
 * one returns at once, so response time alone would reveal which addresses
 * are registered. Holding every outcome of those endpoints (real send, decoy,
 * throttled, provider failure, unexpected error) to the same window removes
 * that signal. The window must sit above the provider's usual latency; a send
 * that takes longer than the chosen point is simply returned when it finishes.
 *
 * The static provider delivers nothing and adds no latency, so there is
 * nothing to hide and no delay is applied.
 */
export async function withUniformResponseTime<T>(channel: VerificationChannel, work: () => Promise<T>): Promise<T> {
  if (getOtpSender(channel).usesStaticCode) return work();

  const targetMs = randomInt(env.OTP_UNIFORM_RESPONSE_MIN_MS, env.OTP_UNIFORM_RESPONSE_MAX_MS + 1);
  const startedAt = performance.now();
  try {
    return await work();
  } finally {
    const remainingMs = targetMs - (performance.now() - startedAt);
    if (remainingMs > 0) await delay(remainingMs);
  }
}
