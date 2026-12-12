export function memoryStore() {
  const files = new Map();
  const key = (userId, day) => `${userId}:${day}`;
  return {
    count: (userId, day) => files.get(key(userId, day))?.length ?? 0,
    add: (userId, day, file) => files.set(key(userId, day), [...(files.get(key(userId, day)) ?? []), file]),
  };
}
