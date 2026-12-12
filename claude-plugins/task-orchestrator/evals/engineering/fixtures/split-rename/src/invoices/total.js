export function invoiceTotal(invoice) {
  return invoice.lines.reduce((sum, line) => sum + line.cents, 0);
}
