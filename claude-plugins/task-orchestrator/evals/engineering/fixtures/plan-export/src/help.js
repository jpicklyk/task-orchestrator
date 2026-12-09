import { COMMANDS } from './commands.js';

export function helpText() {
  const rows = COMMANDS.map((c) => `  ${c.usage.padEnd(14)}${c.summary}`);
  return ['usage: todo <command>', '', ...rows].join('\n');
}
