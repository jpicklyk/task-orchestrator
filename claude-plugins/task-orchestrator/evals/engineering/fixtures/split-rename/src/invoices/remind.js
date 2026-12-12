import { Client } from '../client.js';

export function remindClient(client) {
  return `reminder to ${client.email}`;
}
