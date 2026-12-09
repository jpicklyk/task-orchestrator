/** Cents as the text the CSV export writes, e.g. 123450 -> "1,234.50". */
export function formatAmount(cents) {
  return (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
