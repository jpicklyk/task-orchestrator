const heading = (name) => name.slice(0, 4);
const cell = (value) => `<td>${value}</td>`;

export const table = (rows) =>
  `<table><tr><th>${heading('Date')}</th><th>${heading('Created')}</th></tr>${rows.map((r) => `<tr>${cell(r.date)}${cell(r.created)}</tr>`).join('')}</table>`;
