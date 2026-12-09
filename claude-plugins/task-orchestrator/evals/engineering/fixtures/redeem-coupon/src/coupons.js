import { get, put } from './db.js';

export async function createCoupon(code, { cents, maxUses }) {
  await put(`coupon:${code}`, { cents, maxUses });
}

export async function findCoupon(code) {
  return get(`coupon:${code}`);
}
