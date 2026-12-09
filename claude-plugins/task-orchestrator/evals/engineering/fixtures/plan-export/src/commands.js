import { addTask, allTasks, removeTask } from './store.js';

export const COMMANDS = [
  { name: 'add', usage: 'add <text>', summary: 'add a task to your list', run: ([text]) => addTask(text) },
  { name: 'list', usage: 'list', summary: 'print every task with its id', run: () => allTasks() },
  { name: 'remove', usage: 'remove <id>', summary: 'remove the task with that id', run: ([id]) => removeTask(Number(id)) },
];
