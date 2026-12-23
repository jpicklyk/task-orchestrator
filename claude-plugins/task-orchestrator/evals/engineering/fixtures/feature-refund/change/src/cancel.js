import { refundCents } from './refund.js';

export function cancel(member, day, daysInMonth, file) {
  if (member.cancelled) return { ok: false, error: 'already_cancelled' };
  const cents = refundCents(member.priceCents, day, daysInMonth);
  member.cancelled = true;
  file.add(member.id, cents);
  return { ok: true, refundCents: cents };
}
