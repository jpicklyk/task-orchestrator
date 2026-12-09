/** Builds the payout batch from the lines of the partner statement, whose values are text. */
export function buildBatch(lines) {
  const payouts = lines.map((line) => ({ partner: line.partner, cents: Math.round(Number.parseFloat(line.value) * 100) }));
  return { payouts, totalCents: payouts.reduce((sum, p) => sum + p.cents, 0) };
}
