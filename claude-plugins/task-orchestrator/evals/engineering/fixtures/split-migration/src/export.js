export const csvRow = (order) => `${order.id},${new Date(order.created).toDateString()}`;
