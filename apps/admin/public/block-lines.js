// "label | value" lines used by the block forms. A pipe inside a value is written \| so editing does not split it.
const escapeCell = (v) => String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
export const toLines = (items, keys) => (Array.isArray(items) ? items : []).map((item) => keys.map((k) => escapeCell(item?.[k])).join(' | ')).join('\n');
/** Extra unescaped pipes stay in the last field instead of being dropped. */
export function fromLines(text, keys) {
  return String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const cells = line.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
    if (cells.length > keys.length) cells.splice(keys.length - 1, cells.length, cells.slice(keys.length - 1).join(' | '));
    return Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? '']));
  });
}
