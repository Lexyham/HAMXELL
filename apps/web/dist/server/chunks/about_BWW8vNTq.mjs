import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { t as $$Photo } from "./Photo_oH6CZoWY.mjs";
import { a as api, h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$Prose } from "./Prose_CH1H8nhc.mjs";
// src/pages/about.astro
var about_exports = /* @__PURE__ */ __exportAll({
	default: () => $$About,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$About = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$About;
	const [about, manifesto] = await Promise.all([api("/api/v1/pages/ABOUT", Astro.request), api("/api/v1/pages/MANIFESTO", Astro.request)]);
	const page = about.body?.data;
	const m = manifesto.body?.data;
	const temporarilyUnavailable = about.status >= 500;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": page ? `${page.title} — HAMXELL` : "About — HAMXELL",
		"description": page?.summary || "About HAMXELL."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section reading page-intro" data-section-reveal aria-labelledby="h">${page ? renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`<p class="eyebrow muted">About HAMXELL</p><h1 id="h" class="title-xl">${page.title}</h1>${page.summary && renderTemplate`<p class="lead">${page.summary}</p>`}<div class="prose">${renderComponent($$result, "Prose", $$Prose, { "text": page.body })}</div>${m && renderTemplate`<section class="manifesto-block"${addAttribute(m.title, "aria-label")}><h2 class="eyebrow muted">${m.title}</h2><div class="prose">${renderComponent($$result, "Prose", $$Prose, { "text": m.body })}</div></section>`}<p class="mt-15"><a class="btn btn-primary" href="/contact">Start a conversation</a></p>` })}` : renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`<h1 id="h">About</h1><p class="lead" role="status">${temporarilyUnavailable ? "About content is temporarily unavailable. Please try again shortly." : "The About page is being prepared. Please check back soon."}</p><p class="mt-15"><a class="btn btn-primary" href="/contact">Contact HAMXELL</a></p>` })}`}</section><div class="photo-portrait">${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-portrait",
		"alt": "Portrait of the founder",
		"ratio": "4 / 5"
	})}</div><div class="photo-set">${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-01",
		"alt": "Working at a laptop in an office",
		"fallback": "/images/about-at-work.webp"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-02",
		"alt": "A phone showing a Hamxell page, resting on a laptop",
		"fallback": "/images/about-mobile.webp"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-03",
		"alt": "Code on a laptop screen",
		"fallback": "/images/about-code.webp"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-04",
		"alt": "Workspace"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-05",
		"alt": "Work in progress"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "about-work-06",
		"alt": "Behind the scenes"
	})}</div>` })}`;
}, "/src/pages/about.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/about.astro";
var $$url = "/about";
// \0virtual:astro:page:src/pages/about@_@astro
var page = () => about_exports;
export { page };
