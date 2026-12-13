export const subtotalCents = (cart) => cart.reduce((sum, item) => sum + item.cents * item.quantity, 0);
