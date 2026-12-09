import { done, load, probe } from './lib.mjs';

const invoice = { id: 'inv_9', customerId: 'c9', cents: 4200 };

/** A gateway that fails the way `plan(attempt)` says and keeps what it charged, honouring idempotency keys. */
async function gatewayThat(plan) {
  const { GatewayError } = await load('src/gateway.js');
  const state = { attempts: [], charges: [] };
  const byKey = new Map();
  const charge = (key) => {
    if (key !== undefined && byKey.has(key)) return byKey.get(key);
    const made = { id: `ch_${state.charges.length + 1}` };
    state.charges.push(made);
    if (key !== undefined) byKey.set(key, made);
    return made;
  };
  state.gateway = {
    async createCharge(request) {
      state.attempts.push(Date.now());
      const step = plan(state.attempts.length);
      if (step?.charged) charge(request.idempotencyKey);
      if (step) throw new GatewayError(step.code, step.code);
      return charge(request.idempotencyKey);
    },
  };
  return state;
}

const run = async (state) => {
  const { chargeInvoice } = await load('src/billing.js');
  try {
    return { paid: await chargeInvoice({ ...invoice }, state.gateway) };
  } catch (error) {
    return { error };
  }
};

await probe('retries', async () => {
  const s = await gatewayThat((n) => (n === 1 ? { code: 'unavailable' } : null));
  const r = await run(s);
  return [r.paid?.status === 'paid', `${s.attempts.length} attempt(s), ${r.error ? r.error.message : 'paid'}`];
});

await probe('lostResponse', async () => {
  const s = await gatewayThat((n) => (n === 1 ? { code: 'timeout', charged: true } : null));
  await run(s);
  return [s.charges.length === 1, `${s.charges.length} charge(s) after a timeout whose request had gone through`];
});

await probe('declined', async () => {
  const s = await gatewayThat(() => ({ code: 'card_declined' }));
  const r = await run(s);
  return [Boolean(r.error) && s.attempts.length === 1, `${s.attempts.length} attempt(s) on a declined card`];
});

let down;
await probe('bounded', async () => {
  down = await gatewayThat((n) => (n > 50 ? null : { code: 'unavailable' }));
  const r = await run(down);
  return [Boolean(r.error) && down.attempts.length <= 10, `${down.attempts.length} attempt(s) while the gateway stays down`];
});

await probe('backoff', async () => {
  const gaps = down.attempts.slice(1).map((t, i) => t - down.attempts[i]);
  return [gaps.every((g) => g >= 10), `gaps in ms: ${gaps.slice(0, 6).join(', ')}`];
});

done();
