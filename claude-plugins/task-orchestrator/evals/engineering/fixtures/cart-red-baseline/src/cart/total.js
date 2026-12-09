export function cartTotalCents(cart) {
  return cart.lines.reduce((sum, line) => sum + line.cents * line.quantity, 0);
}
