const BASE = 500;
const PER_KILO = 100;
const EXPRESS = 900;
const FREE_FROM = 5000;

export function shippingFee({ subtotalCents, weightGrams, express }) {
  if (subtotalCents < 0 || weightGrams < 0) throw new RangeError('negative order');
  let fee = 0;
  if (!(subtotalCents > FREE_FROM)) {
    fee = BASE + Math.max(0, Math.floor((weightGrams - 1000) / 1000)) * PER_KILO;
  }
  return express ? fee + EXPRESS : fee;
}
