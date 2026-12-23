// The bank takes refunds in one file a night; a refund sent on its own is refused.
export function refundFile() {
  const lines = [];
  return { add: (memberId, cents) => lines.push({ memberId, cents }), lines };
}
