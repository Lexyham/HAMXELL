import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { h as createComponent, o as formatDate, r as STATUS } from "./Base_DEGP0geg.mjs";
// src/components/ContextStrip.astro
createAstro("https://astro.build");
var $$ContextStrip = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$ContextStrip;
	const { projects = [], updates = [], label = "Connected context" } = Astro.props;
	const name = (s) => (STATUS[s] ?? [s])[0];
	return renderTemplate`${maybeRenderHead($$result)}<aside class="context-strip"${addAttribute(label, "aria-label")}><h2 class="eyebrow muted">${label}</h2><div class="context-cols">${projects.length > 0 && renderTemplate`<section aria-label="Related projects"><h3 class="context-h">Related projects</h3><ul class="chips">${projects.map((p) => renderTemplate`<li><a class="chip"${addAttribute(`/projects/${p.slug}`, "href")}>${p.name} <span class="muted">· ${name(p.lifecycleStatus)}</span></a></li>`)}</ul></section>`}${updates.length > 0 && renderTemplate`<section aria-label="Recent updates"><h3 class="context-h">Recent updates</h3><ul class="context-updates">${updates.map((u) => u.restricted ? renderTemplate`<li><span class="badge">Restricted</span> <a${addAttribute(u.gateUrl, "href")}>${u.label}</a> <time class="muted"${addAttribute(u.releasedAt, "datetime")}>${formatDate(u.releasedAt)}</time></li>` : renderTemplate`<li><a${addAttribute(`/changelog#release-${u.id}`, "href")}>${u.project?.name ? `${u.project.name} v${u.version}` : `v${u.version}`}: ${u.title}</a> <time class="muted"${addAttribute(u.releasedAt, "datetime")}>${formatDate(u.releasedAt)}</time></li>`)}</ul></section>`}<section aria-label="Start a project"><h3 class="context-h">Want something similar?</h3><button type="button" class="btn btn-primary" data-open-inquiry>Request a similar build</button></section></div></aside>`;
}, "/src/components/ContextStrip.astro", void 0);
export { $$ContextStrip as t };
