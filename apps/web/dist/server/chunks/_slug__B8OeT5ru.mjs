import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, s as gateUrl, t as $$Base, u as recentUpdates } from "./Base_DEGP0geg.mjs";
import { t as $$JournalArticle } from "./JournalArticle_BbULs7x7.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
// src/pages/journal/[slug].astro
var _slug__exports = /* @__PURE__ */ __exportAll({
	default: () => $$Slug,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Slug = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Slug;
	const slug = encodeURIComponent(Astro.params.slug);
	let { status, body } = await api(`/api/v1/journal/${slug}`, Astro.request);
	let restricted = false;
	let offerGate = false;
	if (status === 404) {
		const r = await api(`/api/v1/restricted/journal/${slug}`, Astro.request);
		if (r.status === 403) offerGate = true;
		else {
			({status, body} = r);
			restricted = status === 200;
		}
	}
	if (restricted) {
		Astro.response.headers.set("Cache-Control", "private, no-store");
		Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	}
	if (status !== 200) Astro.response.status = status === 404 ? 404 : 503;
	const post = body?.data;
	const updates = post && !restricted ? await recentUpdates(Astro.request) : [];
	const hidden = restricted || post?.visibility === "UNLISTED";
	return renderTemplate`${post ? renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": `${post.title} — HAMXELL Journal`,
		"description": post.excerpt || post.title,
		"ogType": "article",
		"noindex": hidden,
		"track": !restricted
	}, { "default": ($$result) => renderTemplate`${renderComponent($$result, "JournalArticle", $$JournalArticle, {
		"post": post,
		"updates": updates
	})}${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {})}` })}` : renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Not found — HAMXELL",
		"noindex": true,
		"track": false
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro error-page" data-section-reveal><p class="eyebrow muted">Journal</p><h1 class="title-xl">${status === 404 ? "Post not found" : "Temporarily unavailable"}</h1><p class="muted my-1"><a href="/journal">Back to the journal</a></p>${offerGate && renderTemplate`<p class="muted">Sent a restricted link? <a${addAttribute(gateUrl(`/journal/${slug}`), "href")}>Continue to the restricted gate</a></p>`}</section>` })}`}`;
}, "/src/pages/journal/[slug].astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/journal/[slug].astro";
var $$url = "/journal/[slug]";
// \0virtual:astro:page:src/pages/journal/[slug]@_@astro
var page = () => _slug__exports;
export { page };
