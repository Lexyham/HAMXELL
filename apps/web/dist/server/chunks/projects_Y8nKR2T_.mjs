import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, r as STATUS, s as gateUrl, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$ProjectCard } from "./ProjectCard_dne3T0-j.mjs";
import { t as $$CollectionEmpty } from "./CollectionEmpty_DUyS2ip7.mjs";
import { t as $$CollectionSwitch } from "./CollectionSwitch_Drjnro_z.mjs";
// src/pages/restricted/projects.astro
var projects_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Projects,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Projects = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Projects;
	const TYPES = [
		["OPEN_SOURCE", "Open source"],
		["COMMERCIAL", "Commercial"],
		["CLIENT_WORK", "Client work"],
		["API", "API"],
		["INTERNAL_TOOL", "Internal tool"],
		["EXPERIMENT", "Experiment"],
		["OTHER", "Other"]
	];
	const sp = Astro.url.searchParams;
	const q = Object.fromEntries([
		"q",
		"keyword",
		"category",
		"tech",
		"lifecycle",
		"type",
		"sort",
		"cursor"
	].map((k) => [k, (sp.get(k) ?? "").trim()]).filter(([, v]) => v));
	const { status, body } = await api("/api/v1/restricted/projects?" + new URLSearchParams({
		limit: "12",
		...q
	}), Astro.request);
	if (status === 403) return Astro.redirect(gateUrl(Astro.url.pathname + Astro.url.search));
	Astro.response.headers.set("Cache-Control", "private, no-store");
	Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	if (status >= 500 || status === 422) Astro.response.status = status === 422 ? 400 : 503;
	const data = body?.data ?? {
		items: [],
		total: 0,
		nextCursor: null
	};
	const active = Object.entries(q).filter(([k]) => k !== "cursor" && k !== "sort");
	const hasFilters = active.length > 0;
	const next = data.nextCursor ? "?" + new URLSearchParams({
		...q,
		cursor: data.nextCursor
	}) : null;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Restricted projects — HAMXELL",
		"description": "Restricted collection.",
		"noindex": true
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">Private collection</p><h1 id="h" class="title-xl">Restricted projects</h1>${renderComponent($$result, "CollectionSwitch", $$CollectionSwitch, { "current": "restricted" })}<div class="filter-toolbar"><details class="filter-disclosure" id="restricted-filter-panel"><summary class="btn filter-trigger" aria-controls="restricted-filters"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"></path><circle cx="16" cy="7" r="2"></circle><circle cx="8" cy="17" r="2"></circle></svg><span>Filters</span>${active.length > 0 && renderTemplate`<span class="filter-count"${addAttribute(`${active.length} active filters`, "aria-label")}>${active.length}</span>`}</summary><form class="filters" id="restricted-filters" method="get" role="search" aria-label="Filter restricted projects"><label class="field">Search<input type="search" name="q"${addAttribute(q.q ?? "", "value")} maxlength="80"></label><label class="field">Keyword<input type="search" name="keyword"${addAttribute(q.keyword ?? "", "value")} maxlength="80"></label><label class="field">Status<select name="lifecycle"><option value="">Any</option>${Object.entries(STATUS).filter(([k]) => k !== "ARCHIVED").map(([k, [l]]) => renderTemplate`<option${addAttribute(k, "value")}${addAttribute(q.lifecycle === k, "selected")}>${l}</option>`)}</select></label><label class="field">Type<select name="type"><option value="">Any</option>${TYPES.map(([k, l]) => renderTemplate`<option${addAttribute(k, "value")}${addAttribute(q.type === k, "selected")}>${l}</option>`)}</select></label><label class="field">Sort<select name="sort">${[
		["newest", "Newest"],
		["updated", "Recently updated"],
		["popular", "Most popular"],
		["alpha", "A–Z"]
	].map(([v, l]) => renderTemplate`<option${addAttribute(v, "value")}${addAttribute((q.sort ?? "newest") === v, "selected")}>${l}</option>`)}</select></label><button class="btn btn-primary" type="submit">Apply</button>${active.length > 0 && renderTemplate`<a class="btn" href="/restricted/projects" aria-label="Reset filters" title="Reset filters">Reset</a>`}</form></details><p class="muted filter-result-count" role="status" aria-live="polite">${status >= 500 ? "Projects are temporarily unavailable." : `${data.total} ${data.total === 1 ? "project" : "projects"}`}</p></div>${data.items.length ? renderTemplate`<ul class="grid mt-1">${data.items.map((p) => renderTemplate`${renderComponent($$result, "ProjectCard", $$ProjectCard, { "p": p })}`)}</ul>` : status < 500 && renderTemplate`${renderComponent($$result, "CollectionEmpty", $$CollectionEmpty, {
		"state": hasFilters ? "filtered" : "unstarted",
		"label": hasFilters ? "Filter results" : "Private collection",
		"count": hasFilters ? "0 matches" : "00 projects",
		"title": hasFilters ? "No matching projects" : "No restricted projects yet",
		"message": hasFilters ? "Nothing in the collection matches these filters. Adjust your search or return to the full collection." : "This collection is waiting for its first project. In the meantime, there is plenty to explore.",
		"actionHref": hasFilters ? "/restricted/projects" : "/projects",
		"actionLabel": hasFilters ? "Clear filters" : "Browse standard projects"
	})}`}${next && renderTemplate`<p class="mt-15"><a class="btn"${addAttribute(next, "href")}>Next page</a></p>`}</section>` })}`;
}, "/src/pages/restricted/projects.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/restricted/projects.astro";
var $$url = "/restricted/projects";
// \0virtual:astro:page:src/pages/restricted/projects@_@astro
var page = () => projects_exports;
export { page };
