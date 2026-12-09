import { get, put, update } from './db.js';

export async function balance(userId) {
  const wallet = await get(`wallet:${userId}`);
  return wallet ? wallet.cents : 0;
}

export async function setFrozen(userId, frozen) {
  await put(`frozen:${userId}`, frozen);
}

export async function credit(userId, cents) {
  if (await get(`frozen:${userId}`)) throw new Error(`wallet ${userId} is frozen`);
  await update(`wallet:${userId}`, (wallet) => ({ cents: (wallet ? wallet.cents : 0) + cents }));
}
