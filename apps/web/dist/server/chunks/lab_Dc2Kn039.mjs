import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, t as $$Base, u as recentUpdates } from "./Base_DEGP0geg.mjs";
import { t as $$ProjectCard } from "./ProjectCard_dne3T0-j.mjs";
import { t as $$CollectionEmpty } from "./CollectionEmpty_DUyS2ip7.mjs";
import { t as $$ContextStrip } from "./ContextStrip_CXtlzAgx.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
// src/pages/lab.astro
var lab_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Lab,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Lab = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Lab;
	const cursor = Astro.url.searchParams.get("cursor") ?? "";
	const { status, body } = await api("/api/v1/projects?" + new URLSearchParams({
		experimental: "true",
		limit: "12",
		sort: "updated",
		...cursor ? { cursor } : {}
	}), Astro.request);
	if (status >= 500) Astro.response.status = 503;
	const data = body?.data ?? {
		items: [],
		total: 0,
		nextCursor: null
	};
	const updates = await recentUpdates(Astro.request);
	const next = data.nextCursor ? "?" + new URLSearchParams({ cursor: data.nextCursor }) : null;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Lab — HAMXELL",
		"description": "Experiments and prototypes. Not finished products."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">Experiments & prototypes</p><h1 id="h" class="title-xl">The Lab</h1><p class="callout callout-warning" role="note">Everything here is an experiment or prototype. Expect rough edges; nothing is presented as a finished product.</p>${data.items.length ? renderTemplate`<ul class="grid mt-1">${data.items.map((p) => renderTemplate`${renderComponent($$result, "ProjectCard", $$ProjectCard, { "p": p })}`)}</ul>` : status >= 500 ? renderTemplate`<p class="muted mt-1" role="status">The lab is temporarily unavailable.</p>` : renderTemplate`${renderComponent($$result, "CollectionEmpty", $$CollectionEmpty, {
		"label": "Experiments & prototypes",
		"count": "00 projects",
		"title": "No experiments public right now",
		"message": "The Lab is quiet for now. Browse the public collection while new experiments take shape.",
		"actionHref": "/projects",
		"actionLabel": "Explore projects"
	})}`}${next && renderTemplate`<p class="mt-15"><a class="btn"${addAttribute(next, "href")}>More experiments</a></p>`}${renderComponent($$result, "ContextStrip", $$ContextStrip, { "updates": updates })}</section>${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {})}` })}`;
}, "/src/pages/lab.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/lab.astro";
var $$url = "/lab";
// \0virtual:astro:page:src/pages/lab@_@astro
var page = () => lab_exports;
export { page };
