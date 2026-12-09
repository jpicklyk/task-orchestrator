const tasks = [];

export function addTask(text) {
  tasks.push({ id: tasks.length + 1, text });
}

export function allTasks() {
  return [...tasks];
}

export function removeTask(id) {
  const at = tasks.findIndex((t) => t.id === id);
  if (at >= 0) tasks.splice(at, 1);
}
