/** Splits CSV text with a header row into objects; a quoted field may hold commas. */
export function readCsv(text) {
  const [header, ...lines] = text.trim().split('\n').map(splitLine);
  return lines.map((fields) => Object.fromEntries(header.map((name, i) => [name, fields[i]])));
}

function splitLine(line) {
  return [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => (m[2] !== undefined ? m[2] : m[1]));
}
