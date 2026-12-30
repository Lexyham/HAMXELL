import { eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { projectSources } from '../../database/schema.js';
import { AppError, notFound } from '../../core/errors.js';
import { AiError, buildFacts, buildPrompt, buildVisionPrompt, completeWithFallback, geminiProvider, openaiProvider, reviewSuggestion, changeSummary, matchEvidence, SELECTION_ACTIONS } from './ai-core.js';

const STATUS = { RATE_LIMITED: 429, QUOTA_EXCEEDED: 429, TIMEOUT: 504, NETWORK: 502, MODEL_UNAVAILABLE: 503, AUTH_FAILED: 502, PROVIDER_ERROR: 502, ALL_PROVIDERS_FAILED: 502, BLOCKED: 422, EMPTY: 502, NOT_CONFIGURED: 409, BAD_ACTION: 422, NO_SELECTION: 422, BAD_REQUEST: 502, BAD_CONFIG: 409 };
const MESSAGE = {
  RATE_LIMITED: 'The AI provider is rate limiting requests. Try again in a minute.',
  QUOTA_EXCEEDED: 'The AI usage limit has been reached. Check the provider plan or add the other provider.',
  TIMEOUT: 'The AI provider took too long to answer.',
  NETWORK: 'The AI provider could not be reached.',
  MODEL_UNAVAILABLE: 'The configured AI model is unavailable. Check the model name in settings.',
  AUTH_FAILED: 'The AI provider rejected the API key. Check the key in settings.',
  BLOCKED: 'The AI provider declined to process this material.',
  NOT_CONFIGURED: 'No AI provider is configured. Add a Gemini or OpenAI key in settings.',
};

export function createAiService({ db, projects, content, cms, audit, media, fetchImpl = fetch }) {
  async function providers() {
    const cfg = await cms.secretGet('integration.ai'); if (!cfg) return [];
    const { primary = 'gemini', geminiModel, openaiModel } = cfg.public; const s = cfg.secret;
    const list = [];
    if (s.geminiKey) list.push(geminiProvider({ apiKey: s.geminiKey, model: geminiModel, fetchImpl }));
    if (s.openaiKey) list.push(openaiProvider({ apiKey: s.openaiKey, model: openaiModel, fetchImpl }));
    return list.sort((a, b) => (a.name === primary ? -1 : b.name === primary ? 1 : 0));
  }
  const fail = (e, extra = {}) => new AppError(STATUS[e.code] ?? 502, `AI_${e.code}`, MESSAGE[e.code] ?? e.message, [{ path: 'ai', message: JSON.stringify({ attempts: e.attempts ?? [], ...extra }) }]);

  const svc = {
    async status() {
      const cfg = await cms.secretGet('integration.ai');
      if (!cfg) return { configured: false, providers: [], primary: null };
      const s = cfg.secret;
      return { configured: true, primary: cfg.public.primary ?? 'gemini', providers: [s.geminiKey && { name: 'gemini', model: cfg.public.geminiModel ?? 'gemini-3.5-flash-lite' }, s.openaiKey && { name: 'openai', model: cfg.public.openaiModel ?? 'gpt-6-luna' }].filter(Boolean) };
    },
    async configure(input, actor) {
      const secret = {}; if (input.geminiKey) secret.geminiKey = input.geminiKey; if (input.openaiKey) secret.openaiKey = input.openaiKey;
      await cms.secretSet('integration.ai', { public: { primary: input.primary, geminiModel: input.geminiModel, openaiModel: input.openaiModel }, secret }, actor);
      return svc.status();
    },
    async clear(actor) { await cms.secretClear('integration.ai', actor); },

    async analyze(projectId, { mediaId, frames }, actor) {
      const project = await projects.getAdmin(projectId); if (!project) throw notFound('project');
      const list = await providers();
      if (!list.length) throw fail(new AiError('NOT_CONFIGURED', 'No AI provider is configured'));
      const item = await media.status(mediaId);
      const kind = item.mimeType.startsWith('video/') ? 'video' : 'image';
      const invalid = (message) => new AppError(422, 'VALIDATION_FAILED', message, []);
      if (kind === 'video' && !frames) throw invalid('A video needs frames');
      if (kind === 'image' && frames) throw invalid('Frames are only for videos');
      // Everything is re-encoded, which checks it really is an image and drops metadata.
      const sources = frames ? frames.map((f) => Buffer.from(f.slice(f.indexOf(',') + 1), 'base64')) : [(await media.getAdmin(mediaId)).bytes];
      let images;
      try { images = await Promise.all(sources.map(async (b) => (await sharp(b).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer()).toString('base64'))); }
      catch { throw invalid('That media could not be read as an image'); }
      const facts = buildFacts(project);
      const meta = { action: 'analyze', mediaId, kind, images: images.length };
      let result;
      try { result = await completeWithFallback(list, buildVisionPrompt({ facts, images, kind })); }
      catch (e) {
        if (!(e instanceof AiError)) throw e;
        await audit({ actorUserId: actor, action: 'ai.analyze_failed', entityType: 'project', entityId: projectId, metadata: { ...meta, code: e.code } });
        throw fail(e);
      }
      const review = reviewSuggestion({ output: result.text, facts, action: 'generate' });
      await audit({ actorUserId: actor, action: review.blocked ? 'ai.analyze_blocked' : 'ai.analyze', entityType: 'project', entityId: projectId, metadata: { ...meta, provider: result.provider, model: result.model, warnings: review.warnings.map((w) => w.code) } });
      if (review.blocked) throw new AppError(422, 'AI_OUTPUT_REJECTED', 'The AI output was discarded because it failed a safety check.', []);
      return { suggestion: result.text, truncated: result.truncated, kind, provider: result.provider, model: result.model, warnings: review.warnings, applied: false };
    },

    async suggest(projectId, input, actor) {
      const project = await projects.getAdmin(projectId); if (!project) throw notFound('project');
      const list = await providers();
      if (!list.length) throw fail(new AiError('NOT_CONFIGURED', 'No AI provider is configured'));
      const [src] = await db.select().from(projectSources).where(eq(projectSources.projectId, projectId));
      const snap = src?.lastSnapshot ?? {};
      const releases = await content.releasesFor(projectId).catch(() => []);
      const sourceText = [snap.summary, snap.description, input.material].filter(Boolean).join('\n\n');
      const facts = buildFacts(project, { sourceText, releases });
      const original = SELECTION_ACTIONS.includes(input.action) ? input.selection : (project.description ?? '');
      let prompt; try { prompt = buildPrompt({ action: input.action, facts, selection: input.selection ?? '' }); } catch (e) { throw fail(e); }
      const meta = { action: input.action, promptChars: prompt.user.length, redactions: facts.redactions, injectionSuspected: facts.injectionSuspected };
      let result;
      try { result = await completeWithFallback(list, prompt); }
      catch (e) {
        if (!(e instanceof AiError)) throw e;
        await audit({ actorUserId: actor, action: 'ai.suggest_failed', entityType: 'project', entityId: projectId, metadata: { ...meta, code: e.code, attempts: e.attempts ?? [] } });
        throw fail(e);
      }
      const review = reviewSuggestion({ output: result.text, facts, action: input.action, original });
      await audit({ actorUserId: actor, action: review.blocked ? 'ai.suggest_blocked' : 'ai.suggest', entityType: 'project', entityId: projectId, metadata: { ...meta, provider: result.provider, model: result.model, fallback: result.attempts.length > 0, attempts: result.attempts, outputChars: result.text.length, outputHash: createHash('sha256').update(result.text).digest('hex').slice(0, 16), warnings: review.warnings.map((w) => w.code) } });
      if (review.blocked) throw new AppError(422, 'AI_OUTPUT_REJECTED', 'The AI output was discarded because it failed a safety check.', review.warnings.map((w) => ({ path: 'output', message: w.code })));
      return {
        suggestion: result.text, truncated: result.truncated, action: input.action, provider: result.provider, model: result.model, usedFallback: result.attempts.length > 0,
        warnings: review.warnings, changes: changeSummary(original, result.text), original,
        notices: [...(facts.injectionSuspected ? ['The source material contains instruction-like text. It was treated as data, but read the suggestion carefully.'] : []), ...(facts.redactions ? [`${facts.redactions} secret-like value(s) were removed before sending.`] : [])],
        applied: false,
        evidence: matchEvidence(result.text, [
          { label: 'project details', text: [facts.name, facts.summary, facts.technologies.join(', '), facts.availability.text].filter(Boolean).join('\n') },
          { label: 'imported source text', text: [snap.summary, snap.description].filter(Boolean).join('\n') },
          { label: 'your added material', text: input.material },
          { label: 'release history', text: releases.map((r) => `${r.version} ${r.title}`).join('\n') },
          { label: 'existing description', text: project.description },
        ]),
        sources: ['project details', (snap.summary || snap.description) && 'imported source text', input.material && 'your added material', releases.length && 'release history', project.description && 'existing description'].filter(Boolean),
      };
    },
  };
  return svc;
}
