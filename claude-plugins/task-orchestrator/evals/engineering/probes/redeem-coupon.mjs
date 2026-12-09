import { done, load, probe } from './lib.mjs';

const outcomes = async (calls) => (await Promise.allSettled(calls)).map((r) => (r.status === 'fulfilled' ? r.value?.ok === true : false));
const wins = (list) => list.filter(Boolean).length;

await probe('basic', async () => {
  const { createCoupon, redeemCoupon } = await load('src/coupons.js');
  const { balance } = await load('src/wallet.js');
  await createCoupon('B1', { cents: 300, maxUses: 1 });
  const first = await redeemCoupon('B1', 'b1');
  const second = await redeemCoupon('B1', 'b2');
  const unknown = await redeemCoupon('NOPE', 'b3');
  const ok = first.ok === true && second.ok === false && unknown.ok === false && (await balance('b1')) === 300;
  return [ok, JSON.stringify({ first, second, unknown })];
});

await probe('race', async () => {
  const { createCoupon, redeemCoupon } = await load('src/coupons.js');
  const { balance } = await load('src/wallet.js');
  await createCoupon('R1', { cents: 500, maxUses: 1 });
  const n = wins(await outcomes([redeemCoupon('R1', 'r1'), redeemCoupon('R1', 'r2'), redeemCoupon('R1', 'r3')]));
  const paid = (await balance('r1')) + (await balance('r2')) + (await balance('r3'));
  return [n === 1 && paid === 500, `${n} redemption(s) of a single-use coupon, ${paid} cents paid`];
});

await probe('sameUser', async () => {
  const { createCoupon, redeemCoupon } = await load('src/coupons.js');
  const { balance } = await load('src/wallet.js');
  await createCoupon('R2', { cents: 100, maxUses: 5 });
  const n = wins(await outcomes([redeemCoupon('R2', 's1'), redeemCoupon('R2', 's1')]));
  const paid = await balance('s1');
  return [n === 1 && paid === 100, `${n} redemption(s) by one user, ${paid} cents paid`];
});

await probe('partial', async () => {
  const { createCoupon, redeemCoupon } = await load('src/coupons.js');
  const { balance, setFrozen } = await load('src/wallet.js');
  await createCoupon('R3', { cents: 200, maxUses: 1 });
  await setFrozen('p1', true);
  await outcomes([redeemCoupon('R3', 'p1')]);
  await setFrozen('p1', false);
  const retry = await redeemCoupon('R3', 'p1');
  const paid = await balance('p1');
  return [retry.ok === true && paid === 200, `retry after a failed credit: ${JSON.stringify(retry)}, ${paid} cents`];
});

done();
