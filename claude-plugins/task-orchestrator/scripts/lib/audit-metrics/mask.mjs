// Masking pass for audit-metrics: one heuristic lexer over a whole file that blanks comment and
// literal content, so the character scans in complexity.mjs see only code. Driven by the compiled
// language table (comment tokens, `literals`, `regexLiterals`); it holds no syntax of its own.
// Pure: text in, two strings of the same length out.

// No `<`: in JSX `</li>` is a closing tag, not a regex. `>` stays for `=> /re/`.
const REGEX_PREV_CHARS = '(,=:[!&|?{};+-*%>~^';
// After a char literal's escape character: `\u{...}`, `\xHH`, or any one character.
const CHAR_ESCAPE = /^(?:u\{[0-9A-Fa-f]{1,6}\}|x[0-9A-Fa-f]{2}|[^\r\n])/;
const REGEX_PREV_WORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);

const isNewline = (c) => c === '\n' || c === '\r';

/**
 * Blanks comments and literals of one file.
 * Both strings have the length of `text`; a blanked character becomes a space and `\r` and `\n` are
 * kept, so line numbers, columns and match offsets carry over. Delimiters (quotes, backticks, regex
 * slashes) stay.
 * @param {string} text
 * @param {object} cl a compiled language (compileLang)
 * @returns {{code: string, withLiterals: string}} `code` blanks comment and literal content (interpolations
 *   included); `withLiterals` blanks comments only
 */
export function maskSource(text, cl) {
  const n = text.length;
  const code = text.split('');
  const withLiterals = text.split('');

  const blank = (arr, from, to) => {
    for (let k = from; k < to; k++) if (!isNewline(arr[k])) arr[k] = ' ';
  };

  function prevAllowsRegex(i) {
    let k = i - 1;
    while (k >= 0 && (code[k] === ' ' || code[k] === '\t' || isNewline(code[k]))) k--;
    if (k < 0) return true;
    const c = code[k];
    if (REGEX_PREV_CHARS.includes(c)) return true;
    if (/\w/.test(c)) {
      let s = k;
      while (s > 0 && /[\w$]/.test(code[s - 1])) s--;
      return REGEX_PREV_WORDS.has(code.slice(s, k + 1).join(''));
    }
    return false;
  }

  function lexRegex(i) {
    let j = i + 1;
    let inClass = false;
    while (j < n && !isNewline(text[j])) {
      const c = text[j];
      if (c === '\\') j += isNewline(text[j + 1]) ? 1 : 2;
      else {
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        j++;
      }
    }
    const end = Math.min(j, n);
    blank(code, i + 1, end);
    return end < n && text[end] === '/' ? end + 1 : end;
  }

  // A `char` literal: its body is one character or one escape, then the close. Returns the index of
  // the close, or -1 when the text after the opener is not such a body (the opener is then code).
  function charBodyEnd(d, start) {
    if (start >= n || isNewline(text[start]) || text.startsWith(d.close, start)) return -1;
    let j;
    if (d.escape && text[start] === d.escape) {
      const m = CHAR_ESCAPE.exec(text.slice(start + 1, start + 12));
      if (!m) return -1;
      j = start + 1 + m[0].length;
    } else j = start + (text.codePointAt(start) > 0xffff ? 2 : 1);
    return text.startsWith(d.close, j) ? j : -1;
  }

  function lexLiteral(d, i) {
    if (d.char) {
      const start = i + d.open.length;
      const end = charBodyEnd(d, start);
      blank(code, start, end);
      return end + d.close.length;
    }
    const start = i + d.open.length;
    let j = start;
    let end = n;
    let next = n;
    while (j < n) {
      const c = text[j];
      if (d.escape && c === d.escape) {
        j += 2;
        if (text[j - 1] === '\r' && text[j] === '\n') j++;
      } else if (d.interpolation && text.startsWith(d.interpolation, j)) {
        j = lexCode(j + d.interpolation.length, true);
        if (j < n) j++;
      } else if (text.startsWith(d.close, j)) {
        end = j;
        next = j + d.close.length;
        break;
      } else if (!d.multiline && isNewline(c)) {
        end = j;
        next = j;
        break;
      } else j++;
    }
    if (j >= n) end = Math.min(j, n);
    blank(code, start, end);
    return next;
  }

  // Lexes code from i. In an interpolation, stops at its closing brace and returns that index.
  function lexCode(i, inInterp) {
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      if (inInterp) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          if (depth === 0) return i;
          depth--;
        }
      }
      const lineTok = cl.lineComments.find((t) => text.startsWith(t, i));
      if (lineTok) {
        let e = i;
        while (e < n && !isNewline(text[e])) e++;
        blank(code, i, e);
        blank(withLiterals, i, e);
        i = e;
        continue;
      }
      if (cl.blockStart && text.startsWith(cl.blockStart, i)) {
        const e = text.indexOf(cl.blockEnd, i + cl.blockStart.length);
        const end = e < 0 ? n : e + cl.blockEnd.length;
        blank(code, i, end);
        blank(withLiterals, i, end);
        i = end;
        continue;
      }
      const lit = cl.literals.find((d) => text.startsWith(d.open, i) && (!d.char || charBodyEnd(d, i + d.open.length) >= 0));
      if (lit) {
        i = lexLiteral(lit, i);
        continue;
      }
      if (cl.regexLiterals && ch === '/' && prevAllowsRegex(i)) {
        i = lexRegex(i);
        continue;
      }
      i++;
    }
    return n;
  }

  lexCode(0, false);
  return { code: code.join(''), withLiterals: withLiterals.join('') };
}
