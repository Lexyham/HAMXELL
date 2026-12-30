import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, o as formatDate, t as $$Base } from "./Base_DEGP0geg.mjs";
// src/pages/journal/index.astro
var journal_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Index,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Index = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Index;
	const sp = Astro.url.searchParams;
	const cursor = sp.get("cursor") ?? "";
	const tag = sp.get("tag") ?? "";
	const { status, body } = await api("/api/v1/journal?" + new URLSearchParams({
		limit: "10",
		...cursor ? { cursor } : {},
		...tag ? { tag } : {}
	}), Astro.request);
	if (status >= 500) Astro.response.status = 503;
	if (status === 400) Astro.response.status = 404;
	const data = body?.data ?? {
		items: [],
		nextCursor: null
	};
	const next = data.nextCursor ? "?" + new URLSearchParams({
		cursor: data.nextCursor,
		...tag ? { tag } : {}
	}) : null;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Journal — HAMXELL",
		"description": "Notes on building HAMXELL projects."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section reading page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">Field notes</p><h1 id="h" class="title-xl">Journal</h1>${tag && renderTemplate`<p class="muted">Tagged <strong>${tag}</strong> · <a href="/journal">Clear</a></p>`}${data.items.length ? renderTemplate`<ul class="stack mt-15">${data.items.map((j) => renderTemplate`<li class="post-card"><p class="muted"><time${addAttribute(j.publishedAt, "datetime")}>${formatDate(j.publishedAt)}</time> · ${j.readingMinutes} min read</p><h2><a${addAttribute(`/journal/${j.slug}`, "href")}>${j.title}</a></h2>${j.excerpt && renderTemplate`<p class="muted">${j.excerpt}</p>`}${j.tags.length > 0 && renderTemplate`<ul class="chips">${j.tags.map((t) => renderTemplate`<li><a class="chip"${addAttribute(`/journal?tag=${encodeURIComponent(t)}`, "href")}>${t}</a></li>`)}</ul>`}</li>`)}</ul>` : renderTemplate`<p class="muted mt-1" role="status">${status >= 500 ? "The journal is temporarily unavailable." : "No posts yet."}</p>`}${next && renderTemplate`<p class="mt-15"><a class="btn"${addAttribute(next, "href")}>Older posts</a></p>`}</section>` })}`;
}, "/src/pages/journal/index.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/journal/index.astro";
var $$url = "/journal";
// \0virtual:astro:page:src/pages/journal/index@_@astro
var page = () => journal_exports;
export { page };
