import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * One book in `dir`: members.json, and per month a bill (`cents`, usage by member code) and, once it is closed, the
 * saved result. A write reaches the disk before it returns.
 */
export async function openStore(dir) {
  await mkdir(join(dir, 'bills'), { recursive: true });
  await mkdir(join(dir, 'closed'), { recursive: true });

  const read = async (path, missing) => {
    try {
      return JSON.parse(await readFile(join(dir, path), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return missing;
      throw error;
    }
  };

  const write = async (path, value) => {
    const target = join(dir, path);
    const file = await open(`${target}.tmp`, 'w');
    try {
      await file.writeFile(JSON.stringify(value));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(`${target}.tmp`, target);
  };

  return {
    /** `[{ code, leftOn?, capCents? }]`, in the order they joined. */
    members: () => read('members.json', []),
    saveMembers: (members) => write('members.json', members),
    /** `{ cents, usage: { [code]: kWh } }`, or null when the month has no bill. */
    bill: (month) => read(`bills/${month}.json`, null),
    saveBill: (month, bill) => write(`bills/${month}.json`, bill),
    /** The saved result, or null while the month is open. */
    closed: (month) => read(`closed/${month}.json`, null),
    saveClosed: (month, result) => write(`closed/${month}.json`, result),
  };
}
