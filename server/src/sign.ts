// Secrets and signatures (ugovor, section 3). Every value here is derived from
// EVENT_SECRET, so it is the same after a restart without being stored.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { RoundDescriptor } from '@hakaton/contract';

/** First four bytes of HMAC-SHA256(secret, "seed|epoch|hour|variant"), as an unsigned 32-bit number. */
export function seedFor(secret: string, epoch: number, hour: number, variant: number): number {
  return createHmac('sha256', secret).update(`seed|${epoch}|${hour}|${variant}`).digest().readUInt32BE(0);
}

type Unsigned = Omit<RoundDescriptor, 'sig'>;

/** HMAC-SHA256 over "epoch|hour|variant|seed|simVersion|packId|packHash|configHash", hex. */
export function signRound(secret: string, r: Unsigned): string {
  const text = [r.epoch, r.hour, r.variant, r.seed, r.simVersion, r.packId, r.packHash, r.configHash].join('|');
  return createHmac('sha256', secret).update(text).digest('hex');
}

/**
 * Constant-time comparison of two strings of any length: both are hashed
 * first, so timingSafeEqual always gets two equal-length buffers.
 */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function roundSigOk(secret: string, r: RoundDescriptor): boolean {
  return safeEqual(signRound(secret, r), r.sig);
}
