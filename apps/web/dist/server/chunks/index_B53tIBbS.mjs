import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, h as createComponent, r as STATUS, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$ProjectCard } from "./ProjectCard_dne3T0-j.mjs";
import { t as $$CollectionEmpty } from "./CollectionEmpty_DUyS2ip7.mjs";
import { t as $$CollectionSwitch } from "./CollectionSwitch_Drjnro_z.mjs";
// src/pages/projects/index.astro
var projects_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Index,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Index = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Index;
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
		"featured",
		"year",
		"sort",
		"cursor"
	].map((k) => [k, (sp.get(k) ?? "").trim()]).filter(([, v]) => v));
	const [{ status, body }, facetRes] = await Promise.all([api("/api/v1/projects?" + new URLSearchParams({
		limit: "12",
		...q
	}), Astro.request), api("/api/v1/projects-facets", Astro.request)]);
	const facets = facetRes.body?.data ?? {
		categories: [],
		technologies: [],
		years: []
	};
	const without = (k) => {
		const n = new URLSearchParams(Object.entries(q).filter(([x]) => x !== k && x !== "cursor"));
		return n.size ? `?${n}` : "/projects";
	};
	const LABELS = {
		q: "Search",
		keyword: "Keyword",
		keyword: "Keyword",
		category: "Category",
		tech: "Technology",
		lifecycle: "Status",
		type: "Type",
		featured: "Featured",
		year: "Year"
	};
	if (status >= 500) Astro.response.status = 503;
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
		"title": "Projects — HAMXELL",
		"description": "Browse HAMXELL projects by status, technology and category.",
		"ogUrl": new URL(Object.keys(q).some((k) => k !== "cursor") ? `/projects?${new URLSearchParams(Object.entries(q).filter(([k]) => k !== "cursor"))}` : "/projects", Astro.url.origin).toString()
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro" data-section-reveal aria-labelledby="h"><p class="eyebrow muted">Selected work</p><h1 id="h" class="title-xl">Projects</h1>${renderComponent($$result, "CollectionSwitch", $$CollectionSwitch, { "current": "standard" })}<div class="filter-toolbar"><details class="filter-disclosure" id="projects-filter-panel"><summary class="btn filter-trigger" aria-controls="project-filters"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"></path><circle cx="16" cy="7" r="2"></circle><circle cx="8" cy="17" r="2"></circle></svg><span>Filters</span>${active.length > 0 && renderTemplate`<span class="filter-count"${addAttribute(`${active.length} active filters`, "aria-label")}>${active.length}</span>`}</summary><form class="filters" id="project-filters" method="get" role="search" aria-label="Filter projects"><label class="field">Search<input type="search" name="q"${addAttribute(q.q ?? "", "value")} maxlength="80"></label><label class="field">Keyword<input type="search" name="keyword"${addAttribute(q.keyword ?? "", "value")} maxlength="80"></label><label class="field">Status<select name="lifecycle"><option value="">Any</option>${Object.entries(STATUS).filter(([k]) => k !== "ARCHIVED").map(([k, [l]]) => renderTemplate`<option${addAttribute(k, "value")}${addAttribute(q.lifecycle === k, "selected")}>${l}</option>`)}</select></label><label class="field">Type<select name="type"><option value="">Any</option>${TYPES.map(([k, l]) => renderTemplate`<option${addAttribute(k, "value")}${addAttribute(q.type === k, "selected")}>${l}</option>`)}</select></label><label class="field">Sort<select name="sort">${[
		["newest", "Newest"],
		["updated", "Recently updated"],
		["popular", "Most popular"],
		["alpha", "A–Z"]
	].map(([v, l]) => renderTemplate`<option${addAttribute(v, "value")}${addAttribute((q.sort ?? "newest") === v, "selected")}>${l}</option>`)}</select></label><label class="field">Category<select name="category"><option value="">Any</option>${facets.categories.map((f) => renderTemplate`<option${addAttribute(f.value, "value")}${addAttribute(q.category === f.value, "selected")}>${f.value} (${f.count})</option>`)}</select></label><label class="field">Technology<select name="tech"><option value="">Any</option>${facets.technologies.map((f) => renderTemplate`<option${addAttribute(f.value, "value")}${addAttribute(q.tech === f.value, "selected")}>${f.value} (${f.count})</option>`)}</select></label><label class="field">Year<select name="year"><option value="">Any</option>${facets.years.map((f) => renderTemplate`<option${addAttribute(f.value, "value")}${addAttribute(q.year === f.value, "selected")}>${f.value}</option>`)}</select></label><label class="check"><input type="checkbox" name="featured" value="true"${addAttribute(q.featured === "true", "checked")}> Featured only</label><button class="btn btn-primary" type="submit">Apply</button>${active.length > 0 && renderTemplate`<a class="btn" href="/projects" aria-label="Reset filters" title="Reset filters">Reset</a>`}</form></details><p class="muted filter-result-count" role="status" aria-live="polite">${status >= 500 ? "Projects are temporarily unavailable." : status === 422 ? "That search is not valid. Shorten it or reset the filters." : `${data.total} ${data.total === 1 ? "project" : "projects"}`}</p></div>${active.length > 0 && renderTemplate`<p><button type="button" class="btn" data-share data-share-filtered data-share-title="HAMXELL projects">Share this view</button></p>`}${active.length > 0 && renderTemplate`<ul class="chips" aria-label="Active filters">${active.map(([k, v]) => renderTemplate`<li><a class="chip"${addAttribute(without(k), "href")}${addAttribute(`Remove filter ${LABELS[k] ?? k}: ${v}`, "aria-label")}>${LABELS[k] ?? k}: ${v} ✕</a></li>`)}</ul>`}${data.items.length ? renderTemplate`<ul class="grid mt-1">${data.items.map((p) => renderTemplate`${renderComponent($$result, "ProjectCard", $$ProjectCard, { "p": p })}`)}</ul>` : status < 500 && status !== 422 && renderTemplate`${renderComponent($$result, "CollectionEmpty", $$CollectionEmpty, {
		"state": hasFilters ? "filtered" : "unstarted",
		"label": hasFilters ? "Filter results" : "Selected work",
		"count": hasFilters ? "0 matches" : "00 projects",
		"title": hasFilters ? "No matching projects" : "No projects yet",
		"message": hasFilters ? "Nothing in the collection matches these filters. Adjust your search or return to the full collection." : "There are no public projects to browse right now. Explore the Lab for experiments and prototypes.",
		"actionHref": hasFilters ? "/projects" : "/lab",
		"actionLabel": hasFilters ? "Clear filters" : "Explore the Lab"
	})}`}${next && renderTemplate`<p class="mt-15"><a class="btn"${addAttribute(next, "href")}>Next page</a></p>`}</section>` })}`;
}, "/src/pages/projects/index.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/projects/index.astro";
var $$url = "/projects";
// \0virtual:astro:page:src/pages/projects/index@_@astro
var page = () => projects_exports;
export { page };
