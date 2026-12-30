import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$JournalArticle } from "./JournalArticle_BbULs7x7.mjs";
// src/pages/preview/journal/[id].astro
var _id__exports = /* @__PURE__ */ __exportAll({
	default: () => $$Id,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Id = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Id;
	const { exp = "", sig = "" } = Object.fromEntries(Astro.url.searchParams);
	const { status, body } = await api(`/api/v1/preview/journal/${encodeURIComponent(Astro.params.id)}?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`, Astro.request);
	const post = body?.data;
	Astro.response.headers.set("Cache-Control", "no-store");
	Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	if (!post) Astro.response.status = status === 503 ? 503 : 404;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Preview — HAMXELL",
		"noindex": true,
		"track": false
	}, { "default": ($$result) => renderTemplate`${post ? renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<p class="section preview-status muted" role="status">Preview of the saved post. Visibility: ${post.visibility}.</p>${renderComponent($$result, "JournalArticle", $$JournalArticle, {
		"post": post,
		"preview": true
	})}` })}` : renderTemplate`<section class="section page-intro preview-error" data-section-reveal><p class="eyebrow muted">Private preview</p><h1 class="title-xl">Preview link expired or invalid</h1><p class="muted">Request a fresh preview link from the site owner.</p></section>`}` })}`;
}, "/src/pages/preview/journal/[id].astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/preview/journal/[id].astro";
var $$url = "/preview/journal/[id]";
// \0virtual:astro:page:src/pages/preview/journal/[id]@_@astro
var page = () => _id__exports;
export { page };
