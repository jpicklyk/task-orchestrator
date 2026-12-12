// Rounding rules for tax came in with PAY-88; see the finance handbook.
export function total(lines, taxRate) {
  const net = lines.reduce((sum, line) => sum + line.cents * line.quantity, 0);
  return Math.floor(net * (1 + taxRate));
}
