import { Client } from '../client.js';

export function sendInvoice(client) {
  return `to ${client.email}`;
}
