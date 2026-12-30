import { describe, it, expect, beforeAll } from 'vitest';
import sharp from 'sharp';
import { aiAnalyzeSchema } from '../../shared/validation/ai.js';
import { buildVisionPrompt, buildFacts, geminiProvider, openaiProvider } from '../../server/src/modules/ai/ai-core.js';

describe('media analysis', () => {
  let jpeg;
  beforeAll(async () => { jpeg = (await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer()).toString('base64'); });

  it('accepts only bounded JPEG frames', () => {
    const mediaId = '00000000-0000-4000-8000-000000000000';
    expect(aiAnalyzeSchema.safeParse({ mediaId, frames: [`data:image/jpeg;base64,${jpeg}`] }).success).toBe(true);
    expect(aiAnalyzeSchema.safeParse({ mediaId, frames: ['https://example.com/a.jpg'] }).success).toBe(false);
    expect(aiAnalyzeSchema.safeParse({ mediaId, frames: Array(7).fill(`data:image/jpeg;base64,${jpeg}`) }).success).toBe(false);
  });

  it('sends the images to both providers', async () => {
    const facts = buildFacts({ name: 'Atlas', lifecycleStatus: 'CONCEPT' });
    const prompt = buildVisionPrompt({ facts, images: [jpeg], kind: 'image' });
    const sent = [];
    const reply = (body) => async (_url, init) => { sent.push(init.body); return new Response(JSON.stringify(body)); };
    await geminiProvider({ apiKey: 'k', fetchImpl: reply({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) }).complete(prompt);
    await openaiProvider({ apiKey: 'k', fetchImpl: reply({ choices: [{ message: { content: 'ok' } }] }) }).complete(prompt);
    expect(sent.every((b) => b.includes(jpeg))).toBe(true);
    expect(prompt.user).toContain('visibly shown');
  });
});
