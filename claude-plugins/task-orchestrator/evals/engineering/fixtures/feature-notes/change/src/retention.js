const DAY = 24 * 60 * 60 * 1000;

export function makeNotebook() {
  const rules = new Map();
  const notes = new Map();
  return {
    setRule: (tag, days) => rules.set(tag, days),
    add: (id, createdAt) => notes.set(id, { id, createdAt, tags: [], expiresAt: null }),
    tag(id, tag) {
      const note = notes.get(id);
      note.tags.push(tag);
      const days = rules.get(tag);
      if (days === undefined) return;
      const expiresAt = note.createdAt + days * DAY;
      note.expiresAt = note.expiresAt === null ? expiresAt : Math.min(note.expiresAt, expiresAt);
    },
    expired: (now) => [...notes.values()].filter((n) => n.expiresAt !== null && n.expiresAt <= now).map((n) => n.id),
  };
}
