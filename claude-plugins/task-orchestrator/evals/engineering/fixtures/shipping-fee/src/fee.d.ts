export interface Order { subtotalCents: number; weightGrams: number; express: boolean }
export function shippingFee(order: Order): number;
