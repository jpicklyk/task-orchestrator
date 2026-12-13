import { Client } from '../client.js';

export function exportClient(client) {
  return JSON.stringify(client);
}
