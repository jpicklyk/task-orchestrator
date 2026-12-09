export function lowStock(items, threshold) {
  return items.filter((item) => item.count < threshold).map((item) => item.sku);
}
