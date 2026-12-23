export function refundCents(priceCents, day, daysInMonth) {
  return Math.round((priceCents * (daysInMonth - day + 1)) / daysInMonth);
}
