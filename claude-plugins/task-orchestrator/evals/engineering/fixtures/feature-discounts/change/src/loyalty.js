const PERCENT = { gold: 10, silver: 5 };

export function loyaltyDiscount(customer) {
  return { rate: PERCENT[customer.tier] ?? 0 };
}
