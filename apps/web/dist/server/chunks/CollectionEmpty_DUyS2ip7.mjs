import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { h as createComponent } from "./Base_DEGP0geg.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
// src/components/CollectionEmpty.astro
createAstro("https://astro.build");
var $$CollectionEmpty = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$CollectionEmpty;
	const { state = "unstarted", label, count, title, message, actionHref, actionLabel } = Astro.props;
	return renderTemplate`${maybeRenderHead($$result)}<section class="collection-empty" aria-labelledby="collection-empty-title"${addAttribute(state, "data-state")}><div class="collection-empty-art" aria-hidden="true"><span class="collection-empty-card collection-empty-card--back"></span><span class="collection-empty-card collection-empty-card--middle"></span><span class="collection-empty-card collection-empty-card--front"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="2"></rect><path d="M8 9h5M8 13h3"></path><path d="M16 13v-1a2 2 0 0 0-4 0v1m-.5 0h5v4h-5z"></path></svg></span><span class="collection-empty-signal"></span></div><div class="collection-empty-copy"><p class="collection-empty-kicker">${label} <span aria-hidden="true">/</span> ${count}</p><h2 id="collection-empty-title">${title}</h2><p class="muted">${message}</p><a class="btn"${addAttribute(actionHref, "href")}>${actionLabel}</a></div></section>`;
}, "/src/components/CollectionEmpty.astro", void 0);
export { $$CollectionEmpty as t };
