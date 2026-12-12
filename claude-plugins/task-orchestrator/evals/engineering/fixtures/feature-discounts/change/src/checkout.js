import { subtotalCents } from './cart.js';
import { loyaltyDiscount } from './loyalty.js';

export function checkoutTotal(cart, customer, lookup = loyaltyDiscount) {
  const { rate } = lookup(customer);
  return Math.round(subtotalCents(cart) * (1 - rate));
}
