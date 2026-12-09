// Key-value store. Every call is asynchronous, like the hosted store it stands in for.
const rows = new Map();
const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

export async function get(key) {
  await roundTrip();
  return structuredClone(rows.get(key));
}

export async function put(key, value) {
  await roundTrip();
  rows.set(key, structuredClone(value));
}

/** Applies `change(current)` and stores what it returns, as one step. */
export async function update(key, change) {
  await roundTrip();
  const next = change(structuredClone(rows.get(key)));
  rows.set(key, structuredClone(next));
  return structuredClone(next);
}
