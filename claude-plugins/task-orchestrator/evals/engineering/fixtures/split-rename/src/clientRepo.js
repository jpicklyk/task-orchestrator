import { Client } from './client.js';

export const findClient = (db, id) => new Client(id, db.emails.get(id));
