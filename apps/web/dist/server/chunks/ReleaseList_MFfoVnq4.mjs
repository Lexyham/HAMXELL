import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { h as createComponent } from "./Base_DEGP0geg.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { t as $$Reactions } from "./Reactions_sygOkA88.mjs";
// src/components/ReleaseList.astro
createAstro("https://astro.build");
var $$ReleaseList = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$ReleaseList;
	const { releases = [], showProject = false } = Astro.props;
	const fmt = (iso) => new Date(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC"
	});
	const GROUPS = [
		["featuresAdded", "Added"],
		["designChanges", "Design"],
		["improvements", "Improved"],
		["bugFixes", "Fixed"]
	];
	return renderTemplate`${maybeRenderHead($$result)}<ol class="timeline">${releases.map((r) => r.restricted ? renderTemplate`<li class="release release-restricted"><p class="release-meta"><span class="badge">Restricted</span> <time${addAttribute(r.releasedAt, "datetime")}>${fmt(r.releasedAt)}</time></p><h3>${r.label}</h3><p class="muted"><a${addAttribute(r.gateUrl, "href")}>View the restricted collection</a> to see details.</p></li>` : renderTemplate`<li class="release"${addAttribute(`release-${r.id}`, "id")}><p class="release-meta"><span class="badge">v${r.version}</span> <time${addAttribute(r.releasedAt, "datetime")}>${fmt(r.releasedAt)}</time>${showProject && r.project && renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate` · <a${addAttribute(`/projects/${r.project.slug}`, "href")}>${r.project.name}</a>` })}`}</p><h3>${r.title}</h3>${r.reason && renderTemplate`<p class="muted prose">${r.reason}</p>`}${GROUPS.filter(([k]) => r[k]?.length).map(([k, label]) => renderTemplate`<section${addAttribute(label, "aria-label")}><h4 class="eyebrow muted">${label}</h4><ul class="bullets">${r[k].map((t) => renderTemplate`<li>${t}</li>`)}</ul></section>`)}${r.media?.length > 0 && renderTemplate`<ul class="gallery">${r.media.map((m) => renderTemplate`<li><img${addAttribute(m, "src")} alt="" loading="lazy" width="640" height="360" data-lightbox${addAttribute(r.id, "data-group")}${addAttribute(`${r.title} v${r.version}`, "data-caption")}></li>`)}</ul>`}${renderComponent($$result, "Reactions", $$Reactions, {
		"type": "PROJECT_RELEASE",
		"id": r.id,
		"counts": r.reactions
	})}</li>`)}</ol>`;
}, "/src/components/ReleaseList.astro", void 0);
export { $$ReleaseList as t };
