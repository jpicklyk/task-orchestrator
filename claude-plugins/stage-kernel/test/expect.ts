// The few matchers the tests use, over node:assert.
import assert from 'node:assert/strict';

export function expect(actual: any) {
  const contains = (part: any) => (typeof actual === 'string' ? actual.includes(part) : actual.some((x: any) => x === part));
  const subset = (want: any, got: any): boolean => want === null || typeof want !== 'object'
    ? Object.is(want, got)
    : got !== null && typeof got === 'object' && Object.keys(want).every((k) => subset(want[k], got[k]));
  const show = (v: any) => JSON.stringify(v)?.slice(0, 2000);
  return {
    toBe: (want: any) => assert.strictEqual(actual, want),
    toEqual: (want: any) => assert.deepStrictEqual(plain(actual), plain(want)),
    toContain: (part: any) => assert.ok(contains(part), `${show(actual)} does not contain ${show(part)}`),
    toMatchObject: (want: any) => assert.ok(subset(want, actual), `${show(actual)} does not match ${show(want)}`),
    toBeUndefined: () => assert.strictEqual(actual, undefined),
    toBeGreaterThan: (n: number) => assert.ok(actual > n, `${actual} is not greater than ${n}`),
    not: { toContain: (part: any) => assert.ok(!contains(part), `${show(actual)} contains ${show(part)}`) },
  };
}

// Compare as JSON does, so an absent key equals an undefined one and vm-realm objects compare by value.
function plain(v: any) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}
