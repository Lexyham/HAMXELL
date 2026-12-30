import { z } from 'zod';

const TIME = '(?:(\\d{2,}):)?([0-5]\\d):([0-5]\\d)\\.(\\d{3})';
const CUE = new RegExp(`^${TIME}[ \\t]+-->[ \\t]+${TIME}(?:[ \\t].*)?$`);
const ms = (h, m, s, f) => ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);

export function isWebVtt(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (!/^WEBVTT(?:[ \t].*)?$/.test(lines[0]) || text.includes('\0')) return false;
  const timings = lines.filter((l) => l.includes('-->'));
  return timings.length > 0 && timings.every((l) => {
    const m = CUE.exec(l);
    return Boolean(m) && ms(m[1], m[2], m[3], m[4]) < ms(m[5], m[6], m[7], m[8]);
  });
}

export const captionLang = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/);
export const captionSchema = z.object({
  lang: captionLang,
  label: z.string().trim().min(1).max(40),
  vtt: z.string().max(200_000).refine(isWebVtt, 'Not a valid WebVTT file'),
}).strict();
