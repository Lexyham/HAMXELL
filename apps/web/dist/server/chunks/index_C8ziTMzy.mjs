import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, c as loadSite, f as srcset, h as createComponent, m as renderScript, n as DEMO_LABEL, o as formatDate, p as $$Emblem, r as STATUS, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$Photo } from "./Photo_oH6CZoWY.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
// src/components/Collage.astro
createAstro("https://astro.build");
var $$Collage = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Collage;
	const { projects = [] } = Astro.props;
	const own = Object.values([]);
	const stock = [
		"workspace-wide",
		"about-code",
		"about-mobile",
		"about-at-work"
	].map((n) => `/images/${n}.webp`);
	const pool = [
		...projects.map((project) => project.coverUrl).filter(Boolean),
		...own,
		...stock
	];
	const tiles = Array.from({ length: 6 }, (_, i) => pool[i % pool.length]);
	const rows = [pool.slice(0, 6), [...pool.slice(0, 6)].reverse()];
	return renderTemplate`${maybeRenderHead($$result)}<section class="collage" aria-labelledby="collage-h" data-astro-cid-g7jndvyf><h2 id="collage-h" data-astro-cid-g7jndvyf>Built across one ecosystem</h2>${tiles.map((src, i) => renderTemplate`<img${addAttribute(`tile tile-${i + 1}`, "class")}${addAttribute(src, "src")} alt="" width="640" height="400" loading="lazy" data-astro-cid-g7jndvyf>`)}<a class="btn" href="/projects" data-astro-cid-g7jndvyf>See all projects</a></section><div class="reel" aria-hidden="true" data-astro-cid-g7jndvyf>${rows.map((row) => renderTemplate`<div class="reel-run" data-astro-cid-g7jndvyf>${[...row, ...row].map((src) => renderTemplate`<img${addAttribute(src, "src")} alt="" width="640" height="400" loading="lazy" data-astro-cid-g7jndvyf>`)}</div>`)}</div>`;
}, "/src/components/Collage.astro", void 0);
// src/pages/index.astro
var pages_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Index,
	file: () => $$file,
	url: () => ""
});
createAstro("https://astro.build");
var $$Index = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Index;
	const r = Astro.request;
	const previewToken = Astro.url.searchParams.get("preview");
	const [projectsRes, caps, lab, journal, changelog, manifesto, facetRes] = await Promise.all([
		api("/api/v1/projects?limit=12&sort=featured", r),
		api("/api/v1/capabilities", r),
		api("/api/v1/projects?experimental=true&limit=3&sort=updated", r),
		api("/api/v1/journal?limit=3", r),
		api("/api/v1/changelog?limit=3", r),
		api("/api/v1/pages/MANIFESTO", r),
		api("/api/v1/projects-facets", r)
	]);
	const flagship = (projectsRes.body?.data?.items ?? []).filter((p) => p.coverUrl).slice(0, 4);
	const capList = caps.body?.data ?? [];
	const labList = lab.body?.data?.items ?? [];
	const posts = journal.body?.data?.items ?? [];
	const releases = changelog.body?.data?.items ?? [];
	const categories = facetRes.body?.data?.categories ?? [];
	let site;
	try {
		site = await loadSite(r, previewToken);
	} catch {
		Astro.response.status = 404;
		return Astro.redirect("/404");
	}
	const home = site.home;
	const order = (site.home?.sections ?? [
		"flagship",
		"capabilities",
		"lab",
		"contact"
	].map((id) => ({
		id,
		visible: true
	}))).filter((x) => x.visible).map((x) => x.id);
	const lines = (manifesto.body?.data?.body ?? "").split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": `${site.identity.title} — a living showcase`,
		"intro": true,
		"noindex": !!previewToken,
		"track": !previewToken
	}, { "default": ($$result) => renderTemplate`${previewToken && renderTemplate`${maybeRenderHead($$result)}<aside class="panel home-preview-note" role="status">Private preview · Unsaved website settings · Not published</aside>`}<section class="hero act" data-tone="dark" data-section-reveal aria-labelledby="hero-h"><div><p class="eyebrow muted">${home.heroEyebrow}</p><h1 id="hero-h">${home.heroTitle}</h1><p>${home.heroBody}</p><div class="cluster"><a class="btn btn-primary"${addAttribute(home.primaryActionHref, "href")}>${home.primaryActionLabel}</a><a class="btn"${addAttribute(home.secondaryActionHref, "href")}>${home.secondaryActionLabel}</a></div><a class="scroll-cue"${addAttribute(`#${order[0]}`, "href")} aria-label="Scroll to the next section">Scroll <span aria-hidden="true">↓</span></a><a class="identity-link" href="/identity/">✦ The HAMXELL name story</a></div>${home.heroImageMediaId ? renderTemplate`<img class="hero-image"${addAttribute(`/media/${home.heroImageMediaId}`, "src")}${addAttribute(home.heroImageAlt, "alt")} width="640" height="640">` : renderTemplate`<div class="sculpture" data-sculpture>${renderComponent($$result, "Emblem", $$Emblem, {
		"size": 340,
		"label": "HAMXELL emblem",
		"class": "hero-mark"
	})}</div>`}</section><div class="marquee" aria-hidden="true"><div class="marquee-run">${Array.from({ length: 2 }, () => renderTemplate`<span>One ecosystem. Multiple products. One identity.</span>`)}</div></div><figure class="editorial-slot">${renderComponent($$result, "Photo", $$Photo, {
		"name": "home-01",
		"alt": "Laptop showing code on a desk lit in teal",
		"ratio": "16 / 9",
		"fallback": "/images/workspace-wide.webp"
	})}</figure><div class="photo-set">${renderComponent($$result, "Photo", $$Photo, {
		"name": "home-02",
		"alt": "A second view of the work"
	})}${renderComponent($$result, "Photo", $$Photo, {
		"name": "home-03",
		"alt": "A detail from the studio"
	})}</div><div class="shutter" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${renderComponent($$result, "Collage", $$Collage, { "projects": flagship })}${order.map((id, i) => renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`<div class="shutter" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${id === "flagship" ? renderTemplate`<section class="act" id="flagship"${addAttribute(i % 2 ? "dark" : "light", "data-tone")} data-section-reveal aria-labelledby="flagship-h"><h2 id="flagship-h" class="act-title">Flagship work</h2>${flagship.length ? renderTemplate`<ul class="track"${addAttribute(flagship.length, "data-count")} aria-label="Flagship projects">${flagship.map((p) => renderTemplate`<li class="track-item"><a class="flag-card"${addAttribute(`/projects/${p.slug}`, "href")} data-cursor="VIEW"><span class="flag-media"${addAttribute(p.slug, "data-preview")}>${p.coverUrl ? renderTemplate`<img${addAttribute(p.coverUrl, "src")}${addAttribute(srcset(p.coverUrl), "srcset")} sizes="(min-width: 900px) 520px, 90vw" alt="" loading="lazy" width="640" height="360">` : renderTemplate`<div class="ph" aria-hidden="true"></div>`}</span><span class="badge"${addAttribute(p.lifecycleStatus, "data-status")}>${(STATUS[p.lifecycleStatus] ?? [p.lifecycleStatus])[0]}</span>${p.demoClass && renderTemplate`<span class="badge honesty ml-half">${DEMO_LABEL[p.demoClass]}</span>`}<h3>${p.name}</h3><p class="muted">${p.summary}</p></a></li>`)}</ul>` : renderTemplate`<p class="muted" role="status">${projectsRes.status >= 500 ? "Projects are temporarily unavailable." : "No published project covers yet."}</p>`}${categories.length > 0 && renderTemplate`<nav class="home-categories" aria-label="Explore projects by category"><p class="eyebrow muted">Explore by category</p><ul class="chips">${categories.slice(0, 8).map((category) => renderTemplate`<li><a class="chip"${addAttribute(`/projects?category=${encodeURIComponent(category.value)}`, "href")}>${category.value}<span class="muted"> · ${category.count}</span></a></li>`)}</ul></nav>`}</section>` : id === "capabilities" ? renderTemplate`<section id="capabilities"${addAttribute(i % 2 ? "dark" : "light", "data-tone")} class="act" data-section-reveal aria-labelledby="caps-h"><h2 id="caps-h" class="act-title">What I build</h2>${capList.length ? renderTemplate`<div class="caps" data-caps><ul class="cap-tabs" role="tablist" aria-label="Capabilities">${capList.map((c) => renderTemplate`<li role="presentation"><button type="button" role="tab" class="cap-tab"${addAttribute(c.slug, "data-cap-tab")} aria-selected="false">${c.name}</button></li>`)}</ul><div class="cap-panels">${capList.map((c) => renderTemplate`<div class="cap-panel" role="tabpanel"${addAttribute(c.slug, "data-cap-panel")}><h3>${c.name}</h3><p class="muted">${c.summary}</p>${c.projects.length ? renderTemplate`<ul class="chips">${c.projects.map((p) => renderTemplate`<li><a class="chip"${addAttribute(`/projects/${p.slug}`, "href")}>${p.name}</a></li>`)}</ul>` : renderTemplate`<p class="muted">No public proof project yet.</p>`}</div>`)}</div></div>` : renderTemplate`<p class="muted" role="status">Capabilities will appear here once they are published. <a href="/capabilities">See the page</a>.</p>`}</section>` : id === "lab" ? renderTemplate`<section id="lab"${addAttribute(i % 2 ? "dark" : "light", "data-tone")} class="act" data-section-reveal aria-labelledby="lab-h"><h2 id="lab-h" class="act-title">The Lab and the way I work</h2><div class="split"><div>${labList.length ? renderTemplate`<ul class="stack">${labList.map((p) => renderTemplate`<li class="lab-row"><span class="badge"${addAttribute(p.lifecycleStatus, "data-status")}>${(STATUS[p.lifecycleStatus] ?? [p.lifecycleStatus])[0]}</span><a${addAttribute(`/projects/${p.slug}`, "href")}>${p.name}</a><p class="muted">${p.summary}</p></li>`)}</ul>` : renderTemplate`<p class="muted">No public experiments right now.</p>`}<p class="mt-1"><a class="btn" href="/lab">All experiments</a></p></div><div class="manifesto">${lines.length ? lines.map((l) => renderTemplate`<p class="reveal-line" data-reveal>${l}</p>`) : renderTemplate`<p class="muted">Engineering notes will appear here.</p>`}</div></div><div class="pulse" aria-label="Latest updates"><div><h3 class="eyebrow muted">Journal</h3>${posts.length ? renderTemplate`<ul class="stack">${posts.map((j) => renderTemplate`<li><a${addAttribute(`/journal/${j.slug}`, "href")}>${j.title}</a> <span class="muted">${formatDate(j.publishedAt)}</span></li>`)}</ul>` : renderTemplate`<p class="muted">No posts yet.</p>`}</div><div><h3 class="eyebrow muted">Changelog</h3>${releases.length ? renderTemplate`<ul class="stack">${releases.map((x) => x.restricted ? renderTemplate`<li><span class="badge">Restricted</span> <a${addAttribute(x.gateUrl, "href")}>${x.label}</a></li>` : renderTemplate`<li><a${addAttribute(`/projects/${x.project.slug}#release-${x.id}`, "href")}>${x.project.name} v${x.version}</a> <span class="muted">${x.title}</span></li>`)}</ul>` : renderTemplate`<p class="muted">No releases yet.</p>`}</div></div></section>` : id === "contact" ? renderTemplate`<section id="contact"${addAttribute(i % 2 ? "dark" : "light", "data-tone")} class="act closing" data-section-reveal aria-labelledby="close-h"><h2 id="close-h" class="closing-title">Have something to build?</h2><p class="muted prose">Tell me what you need. Every message is read and answered by email.</p><div class="cluster"><button type="button" class="btn btn-primary" id="open-inquiry"><span aria-hidden="true">💬 </span>Start a conversation</button><a class="btn" href="/contact">Contact page</a></div></section>` : null}` })}`)}${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {})}${renderScript($$result, "/src/pages/index.astro?astro&type=script&index=0&lang.ts")}` })}`;
}, "/src/pages/index.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/index.astro";
// \0virtual:astro:page:src/pages/index@_@astro
var page = () => pages_exports;
export { page };
