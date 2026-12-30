import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$ReleaseList } from "./ReleaseList_MFfoVnq4.mjs";
// src/pages/changelog.astro
var changelog_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Changelog,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Changelog = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Changelog;
	const cursor = Astro.url.searchParams.get("cursor") ?? "";
	const { status, body } = await api("/api/v1/changelog?" + new URLSearchParams({
		limit: "20",
		...cursor ? { cursor } : {}
	}));
	if (status >= 500) Astro.response.status = 503;
	if (status === 400) Astro.response.status = 404;
	const data = body?.data ?? {
		items: [],
		nextCursor: null
	};
	const next = data.nextCursor ? "?" + new URLSearchParams({ cursor: data.nextCursor }) : null;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Changelog — HAMXELL",
		"description": "Releases and updates across HAMXELL projects, newest first."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">Product history</p><h1 id="h" class="title-xl">Changelog</h1>${status >= 500 ? renderTemplate`<p class="muted" role="status">The changelog is temporarily unavailable.</p>` : data.items.length ? renderTemplate`${renderComponent($$result, "ReleaseList", $$ReleaseList, {
		"releases": data.items,
		"showProject": true
	})}` : renderTemplate`<p class="muted" role="status">No public releases yet.</p>`}${next && renderTemplate`<p class="mt-15"><a class="btn"${addAttribute(next, "href")}>Older releases</a></p>`}</section>` })}`;
}, "/src/pages/changelog.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/changelog.astro";
var $$url = "/changelog";
// \0virtual:astro:page:src/pages/changelog@_@astro
var page = () => changelog_exports;
export { page };
