import { Client } from '../client.js';

export function clientRow(client) {
  return `${client.id},${client.email}`;
}
