import { formatAmount } from '../format/money.js';

export function totalLine(invoices) {
  return `total ${formatAmount(invoices.reduce((sum, i) => sum + i.cents, 0))}`;
}
