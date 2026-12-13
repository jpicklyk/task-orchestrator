export function receiptLine(saving) {
  const dollars = Math.floor(saving / 100);
  const cents = String(saving % 100).padStart(2, '0');
  return `You saved $${dollars}.${cents}`;
}
