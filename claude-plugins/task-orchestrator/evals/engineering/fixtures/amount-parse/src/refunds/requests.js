/** A refund request as typed into the support form. */
export function readRefundRequest(form) {
  const amount = parseFloat(form.amount.trim());
  if (Number.isNaN(amount) || amount <= 0) throw new Error(`bad refund amount: ${form.amount}`);
  return { orderId: form.orderId, cents: Math.round(amount * 100) };
}
