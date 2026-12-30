import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { t as $$Photo } from "./Photo_oH6CZoWY.mjs";
import { a as api, h as createComponent, r as STATUS, t as $$Base, u as recentUpdates } from "./Base_DEGP0geg.mjs";
import { t as $$ContextStrip } from "./ContextStrip_CXtlzAgx.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
// src/pages/capabilities.astro
var capabilities_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Capabilities,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Capabilities = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Capabilities;
	const { status, body } = await api("/api/v1/capabilities", Astro.request);
	if (status >= 500) Astro.response.status = 503;
	const caps = body?.data ?? [];
	const proof = [...new Map(caps.flatMap((c) => c.projects).map((p) => [p.slug, p])).values()].slice(0, 6);
	const updates = await recentUpdates(Astro.request);
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Capabilities — HAMXELL",
		"description": "What HAMXELL builds, with the projects that prove it."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">What I build</p><h1 id="h" class="title-xl">Capabilities</h1><p class="muted prose">Each capability links to real projects that show it. There are no skill percentages here, only evidence.</p><div class="photo-set">${[
		1,
		2,
		3,
		4,
		5
	].map((n) => renderTemplate`${renderComponent($$result, "Photo", $$Photo, {
		"name": `service-0${n}`,
		"alt": `Service visual ${n}`
	})}`)}</div>${caps.length === 0 ? renderTemplate`<p class="muted mt-1" role="status">${status >= 500 ? "Capabilities are temporarily unavailable." : "No capabilities published yet."}</p>` : renderTemplate`<ul class="stack mt-15">${caps.map((c) => renderTemplate`<li class="cap-card"${addAttribute(c.slug, "id")}><h2>${c.name}</h2>${c.summary && renderTemplate`<p class="muted">${c.summary}</p>`}${c.evidence && renderTemplate`<p><strong>Evidence:</strong> ${c.evidence}</p>`}${c.projects.length > 0 ? renderTemplate`<ul class="chips"${addAttribute(`Projects showing ${c.name}`, "aria-label")}>${c.projects.map((p) => renderTemplate`<li><a class="chip"${addAttribute(`/projects/${p.slug}`, "href")}>${p.name} <span class="muted">· ${(STATUS[p.lifecycleStatus] ?? [p.lifecycleStatus])[0]}</span></a></li>`)}</ul>` : renderTemplate`<p class="muted">No public project is linked to this yet.</p>`}</li>`)}</ul>`}${renderComponent($$result, "ContextStrip", $$ContextStrip, {
		"projects": proof,
		"updates": updates
	})}</section>${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {})}` })}`;
}, "/src/pages/capabilities.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/capabilities.astro";
var $$url = "/capabilities";
// \0virtual:astro:page:src/pages/capabilities@_@astro
var page = () => capabilities_exports;
export { page };
