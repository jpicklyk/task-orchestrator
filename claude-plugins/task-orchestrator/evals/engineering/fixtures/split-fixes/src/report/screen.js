import { table } from './table.js';

export const screen = (rows) => `<button id="export">Exprot</button>${table(rows)}<p>${rows.length + 1} rows</p>`;
