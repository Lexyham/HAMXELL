import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, s as gateUrl, t as $$Base, u as recentUpdates } from "./Base_DEGP0geg.mjs";
import { t as $$ProjectView } from "./ProjectView_DRrnSiIG.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
import { t as $$ContextStrip } from "./ContextStrip_CXtlzAgx.mjs";
// src/pages/projects/[slug].astro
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
	let { status, body } = await api(`/api/v1/projects/${slug}`, Astro.request);
	let restricted = false;
	if (status === 404) {
		const r = await api(`/api/v1/restricted/projects/${slug}`, Astro.request);
		if (r.status === 403) return Astro.redirect(gateUrl(`/projects/${slug}`));
		({status, body} = r);
		restricted = status === 200 || status === 410;
	}
	if (restricted) {
		Astro.response.headers.set("Cache-Control", "private, no-store");
		Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	}
	const data = body?.data;
	if (data?.project.embed?.csp) Astro.response.headers.set("Content-Security-Policy", data.project.embed.csp);
	const strip = data && !restricted && data.project.layout === "LAB_EXPERIMENT";
	const updates = strip ? await recentUpdates(Astro.request) : [];
	if (status !== 200) Astro.response.status = status === 410 ? 410 : status === 404 ? 404 : 503;
	return renderTemplate`${data ? renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": `${restricted ? data.project.name : data.project.ogTitle || data.project.name} — HAMXELL`,
		"description": restricted ? data.project.summary : data.project.ogDescription || data.project.summary,
		"noindex": restricted,
		"ogImage": restricted ? null : data.project.ogImageUrl ?? `/api/v1/projects/${slug}/card.png`,
		"ogType": "article",
		"canonical": restricted ? null : new URL(`/projects/${slug}`, Astro.url.origin).toString()
	}, { "default": ($$result) => renderTemplate`${renderComponent($$result, "ProjectView", $$ProjectView, {
		"project": data.project,
		"related": data.related,
		"sections": data.sections,
		"releases": data.releases
	})}${strip && renderTemplate`${renderComponent($$result, "ContextStrip", $$ContextStrip, {
		"projects": data.related,
		"updates": updates
	})}`}${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {
		"projectId": data.project.id,
		"projectName": data.project.name
	})}` })}` : renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": status === 410 ? "No longer available — HAMXELL" : "Not found — HAMXELL",
		"noindex": true,
		"track": false
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro error-page" data-section-reveal><p class="eyebrow muted">Project</p><h1 class="title-xl">${status === 410 ? "This project is no longer available" : status === 404 ? "Project not found" : "Temporarily unavailable"}</h1><p class="muted my-1"><a href="/projects">Back to all projects</a></p></section>` })}`}`;
}, "/src/pages/projects/[slug].astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/projects/[slug].astro";
var $$url = "/projects/[slug]";
// \0virtual:astro:page:src/pages/projects/[slug]@_@astro
var page = () => _slug__exports;
export { page };
