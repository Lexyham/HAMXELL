import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { h as createComponent, r as STATUS } from "./Base_DEGP0geg.mjs";
// src/components/ProjectCard.astro
createAstro("https://astro.build");
var $$ProjectCard = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$ProjectCard;
	const { p } = Astro.props;
	const [label, tip] = STATUS[p.lifecycleStatus] ?? [p.lifecycleStatus, ""];
	return renderTemplate`${maybeRenderHead($$result)}<li class="card"${addAttribute(p.id, "data-card-id")}>${p.coverUrl ? renderTemplate`<img class="card-media"${addAttribute(p.coverUrl, "src")} alt="" loading="lazy" width="640" height="360">` : renderTemplate`<div class="card-media" aria-hidden="true"></div>`}${!p.isRestricted && renderTemplate`<button type="button" class="btn star"${addAttribute(p.id, "data-star-id")}${addAttribute(p.name, "data-star-name")}${addAttribute(p.slug, "data-star-slug")} aria-pressed="false"${addAttribute(`Star ${p.name}`, "aria-label")} title="Star"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7z"></path></svg></button>`}<div class="card-body"><span class="badge"${addAttribute(p.lifecycleStatus, "data-status")}${addAttribute(tip, "title")}>${label}</span>${p.isRestricted && renderTemplate`<span class="badge ml-half" title="Restricted collection">Restricted</span>`}<h3><a${addAttribute(`/projects/${p.slug}`, "href")}>${p.name}</a></h3><p class="muted">${p.summary}</p><p class="tech">${p.technologies.join(" · ")}</p></div></li>`;
}, "/src/components/ProjectCard.astro", void 0);
export { $$ProjectCard as t };
