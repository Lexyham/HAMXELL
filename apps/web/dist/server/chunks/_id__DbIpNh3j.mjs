import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$ProjectView } from "./ProjectView_DRrnSiIG.mjs";
// src/pages/preview/[id].astro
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
	const { status, body } = await api(`/api/v1/preview/projects/${encodeURIComponent(Astro.params.id)}?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`, Astro.request);
	const data = body?.data;
	Astro.response.headers.set("Cache-Control", "no-store");
	Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	if (!data) Astro.response.status = 404;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Preview — HAMXELL",
		"noindex": true,
		"track": false
	}, { "default": ($$result) => renderTemplate`${data ? renderTemplate`${renderComponent($$result, "ProjectView", $$ProjectView, {
		"project": data.project,
		"related": data.related,
		"sections": data.sections,
		"releases": data.releases,
		"preview": true
	})}` : renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro preview-error" data-section-reveal><p class="eyebrow muted">Private preview</p><h1 class="title-xl">Preview link expired or invalid</h1><p class="muted">Request a fresh preview link from the site owner.</p></section>`}` })}`;
}, "/src/pages/preview/[id].astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/preview/[id].astro";
var $$url = "/preview/[id]";
// \0virtual:astro:page:src/pages/preview/[id]@_@astro
var page = () => _id__exports;
export { page };
