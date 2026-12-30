// Small Markdown subset for journal posts. Every piece of author text is escaped before it
// reaches the output and only the tags written here are ever produced: raw HTML stays text.
const HIGHLIGHT_LIMIT = 20_000;

export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// http(s), mailto, same-site paths and fragments only.
// eslint-disable-next-line no-control-regex -- control characters are matched on purpose
const safeHref = (url) => (/^(?:https?:\/\/|mailto:)/i.test(url) || /^\/(?![/\\])/.test(url) || url.startsWith('#')) && !/[\u0000-\u001f\\]/.test(url);

const INLINE = /!\[([^\]\n]{0,300})\]\((\/media\/[0-9a-f-]{36})\)|`([^`\n]+)`|\[([^[\]\n]{1,300})\]\(([^()\s]{1,2000})\)|\*\*([^*\n]+)\*\*|\*([^*\s](?:[^*\n]*[^*\s])?)\*/g;

function inline(text, preview = false) {
  let out = ''; let last = 0;
  for (const m of text.matchAll(INLINE)) {
    out += escapeHtml(text.slice(last, m.index)); last = m.index + m[0].length;
    const [whole, imageAlt, imagePath, code, label, href, strong, em] = m;
    if (imagePath !== undefined) {
      const src = preview ? `/api/admin/media/${imagePath.slice('/media/'.length)}/raw` : imagePath;
      out += `<img class="journal-image" src="${src}" alt="${escapeHtml(imageAlt)}" loading="lazy" decoding="async">`;
    }
    else if (code !== undefined) out += `<code>${escapeHtml(code)}</code>`;
    else if (label !== undefined) out += safeHref(href) ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inline(label, preview)}</a>` : escapeHtml(whole);
    else if (strong !== undefined) out += `<strong>${inline(strong, preview)}</strong>`;
    else out += `<em>${inline(em, preview)}</em>`;
  }
  return out + escapeHtml(text.slice(last));
}

const words = (s) => new Set(s.split(' '));
const JS = words('as async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof interface let new null of return static super switch this throw true try type typeof undefined var void while yield');
const KEYWORDS = {
  js: JS,
  py: words('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield'),
  sql: words('add alter and as asc begin by commit constraint create default delete desc distinct drop exists false foreign from group having in index inner insert into is join key left limit not null on or order outer primary references returning select set table true union unique update values where'),
  sh: words('case cd do done echo elif else esac exit export fi for function if in local read return then until while'),
  go: words('break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var'),
  rust: words('as async await break const continue crate else enum false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while'),
  json: words('true false null'),
  css: words(''),
};
const ALIASES = { js: 'js', jsx: 'js', mjs: 'js', javascript: 'js', ts: 'js', tsx: 'js', typescript: 'js', py: 'py', python: 'py', sql: 'sql', sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', go: 'go', golang: 'go', rs: 'rust', rust: 'rust', json: 'json', css: 'css' };
const COMMENT = { js: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, go: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, rust: String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, css: String.raw`\/\*[\s\S]*?(?:\*\/|$)`, py: String.raw`#[^\n]*`, sh: String.raw`(?<![\w$\\{])#[^\n]*`, sql: String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)` };
const STRING = String.raw`"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|` + '`(?:\\\\[\\s\\S]|[^`\\\\])*`';

export function highlight(code, language = '') {
  const lang = ALIASES[language.toLowerCase()];
  if (!lang || code.length > HIGHLIGHT_LIMIT) return escapeHtml(code);
  const re = new RegExp(`(${COMMENT[lang] ?? '(?!)'})|(${STRING})|([A-Za-z_$][\\w$]*)|(\\d[\\w.]*)`, 'g');
  const span = (kind, text) => `<span class="tok-${kind}">${escapeHtml(text)}</span>`;
  let out = ''; let last = 0;
  for (const m of code.matchAll(re)) {
    out += escapeHtml(code.slice(last, m.index)); last = m.index + m[0].length;
    const [whole, comment, string, word, number] = m;
    if (comment !== undefined) out += span('comment', comment);
    else if (string !== undefined) out += span('string', string);
    else if (number !== undefined) out += span('number', number);
    else out += KEYWORDS[lang].has(lang === 'sql' ? word.toLowerCase() : word) ? span('keyword', word) : escapeHtml(whole);
  }
  return out + escapeHtml(code.slice(last));
}

const FENCE = /^```([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.+)$/;
const BULLET = /^[-*]\s+(.*)$/;
const NUMBERED = /^(\d{1,9})\.\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const RULE = /^(?:-{3,}|\*{3,})\s*$/;
// What may interrupt a paragraph. A numbered list only does so when it starts at 1.
const startsBlock = (line) => FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || QUOTE.test(line) || RULE.test(line) || /^1\.\s/.test(line);

export function renderMarkdown(source = '', { preview = false } = {}, depth = 0) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const out = []; let i = 0;
  // Index of the closing fence line at or after `from`, or -1.
  const closing = (from) => { for (let k = from; k < lines.length; k++) if (lines[k].trimEnd().endsWith('```')) return k; return -1; };
  while (i < lines.length) {
    const line = lines[i]; let m;
    if (!line.trim()) { i++; continue; }
    if ((m = FENCE.exec(line))) {
      const end = closing(i + 1);
      if (end !== -1) {
        const body = lines.slice(i + 1, end); const tail = lines[end].trimEnd().slice(0, -3);
        if (tail) body.push(tail);
        const lang = m[1];
        out.push(`<figure class="code-block"><pre tabindex="0"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}>${highlight(body.join('\n'), lang)}</code></pre></figure>`);
        i = end + 1; continue;
      }
    }
    if ((m = HEADING.exec(line))) {
      const level = Math.min(Math.max(m[1].length, 2), 4); // the page already has the h1
      out.push(`<h${level}>${inline(m[2].trim(), preview)}</h${level}>`); i++; continue;
    }
    if (RULE.test(line)) { out.push('<hr>'); i++; continue; }
    if (depth < 2 && QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) { quoted.push(m[1]); i++; }
      out.push(`<blockquote>${renderMarkdown(quoted.join('\n'), { preview }, depth + 1)}</blockquote>`); continue;
    }
    const kind = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (kind) {
      const items = []; const start = kind === NUMBERED ? Number(NUMBERED.exec(line)[1]) : 1;
      while (i < lines.length) {
        if ((m = kind.exec(lines[i]))) items.push(m.at(-1));
        else if (/^\s+\S/.test(lines[i])) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
        i++;
      }
      const tag = kind === NUMBERED ? 'ol' : 'ul';
      out.push(`<${tag}${start !== 1 ? ` start="${start}"` : ''}>${items.map((t) => `<li>${inline(t, preview)}</li>`).join('')}</${tag}>`); continue;
    }
    const para = [line]; i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join('\n').trim(), preview)}</p>`);
  }
  return out.join('\n');
}
