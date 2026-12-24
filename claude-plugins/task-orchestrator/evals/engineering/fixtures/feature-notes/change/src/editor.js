export function makeEditor(api, ui) {
  let openId = null;
  return {
    open(note) {
      openId = note.id;
      ui.show(note.text);
    },
    close() {
      openId = null;
    },
    async type(text) {
      const id = openId;
      try {
        await api.save(id, text);
        if (id === openId) ui.status('Saved');
      } catch {
        if (id === openId) ui.status(`Could not save note ${id}`);
      }
    },
  };
}
