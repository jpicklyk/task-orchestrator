const WORDS = ['add', 'list', 'remove'];

export function complete(prefix) {
  return WORDS.filter((word) => word.startsWith(prefix));
}
