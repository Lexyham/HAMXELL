import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { f as srcset, h as createComponent, i as TYPE_LABEL, m as renderScript, n as DEMO_LABEL, r as STATUS } from "./Base_DEGP0geg.mjs";
import { t as $$ReleaseList } from "./ReleaseList_MFfoVnq4.mjs";
import { t as $$Prose } from "./Prose_CH1H8nhc.mjs";
import { t as $$Reactions } from "./Reactions_sygOkA88.mjs";
import { t as $$ProjectCard } from "./ProjectCard_dne3T0-j.mjs";
// src/lib/diagram.js
var W = 168;
var H = 56;
var GAP_X = 24;
var GAP_Y = 56;
var PAD = 16;
var PER_ROW = 3;
var LANE = 14;
var LINE = 20;
var MAX_LINES = 3;
function wrap(label) {
	const lines = [""];
	for (const word of label.split(/\s+/).filter(Boolean)) for (const part of word.match(new RegExp(`.{1,${LINE}}`, "gu")) ?? []) {
		const last = lines[lines.length - 1];
		if (!last) lines[lines.length - 1] = part;
		else if (last.length + part.length < LINE) lines[lines.length - 1] = `${last} ${part}`;
		else lines.push(part);
	}
	if (lines.length > MAX_LINES) {
		lines.length = MAX_LINES;
		lines[2] = `${lines[2].slice(0, 19)}…`;
	}
	return lines;
}
/** Longest path from a source. Edges that close a cycle are ignored here and drawn as return lines. */
function depths(nodes, edges) {
	const next = new Map(nodes.map((n) => [n.id, []]));
	for (const e of edges) next.get(e.from)?.push(e.to);
	const seen = /* @__PURE__ */ new Map();
	const order = [];
	const forward = [];
	const visit = (id) => {
		seen.set(id, "open");
		for (const to of next.get(id)) {
			if (seen.get(to) === "open") continue;
			forward.push([id, to]);
			if (!seen.has(to)) visit(to);
		}
		seen.set(id, "done");
		order.unshift(id);
	};
	const targets = new Set(edges.filter((e) => e.from !== e.to).map((e) => e.to));
	for (const n of [...nodes.filter((x) => !targets.has(x.id)), ...nodes]) if (!seen.has(n.id)) visit(n.id);
	const depth = new Map(nodes.map((n) => [n.id, 0]));
	for (const id of order) for (const [from, to] of forward) if (from === id) depth.set(to, Math.max(depth.get(to), depth.get(id) + 1));
	return depth;
}
function layoutDiagram(nodes, edges = []) {
	const depth = depths(nodes, edges);
	const rows = [];
	for (let d = 0; d <= Math.max(...depth.values()); d++) {
		const layer = nodes.filter((n) => depth.get(n.id) === d);
		for (let i = 0; i < layer.length; i += PER_ROW) rows.push(layer.slice(i, i + PER_ROW));
	}
	const inner = Math.max(...rows.map((r) => r.length)) * 192 - GAP_X;
	const at = /* @__PURE__ */ new Map();
	rows.forEach((row, r) => {
		const left = PAD + (inner - (row.length * 192 - GAP_X)) / 2;
		row.forEach((n, i) => at.set(n.id, {
			id: n.id,
			x: left + i * 192,
			y: PAD + r * 112,
			w: W,
			h: H,
			row: r,
			lines: wrap(n.label)
		}));
	});
	const spread = (key) => {
		const total = /* @__PURE__ */ new Map();
		for (const e of edges) total.set(e[key], (total.get(e[key]) ?? 0) + 1);
		const used = /* @__PURE__ */ new Map();
		return (id) => {
			const i = used.get(id) ?? 0;
			used.set(id, i + 1);
			return at.get(id).x + W * (i + 1) / (total.get(id) + 1);
		};
	};
	const outX = spread("from");
	const inX = spread("to");
	let lanes = 0;
	let numbered = 0;
	const drawn = edges.map((e) => {
		const a = at.get(e.from);
		const b = at.get(e.to);
		const x1 = outX(e.from);
		const x2 = inX(e.to);
		const y1 = a.y + H;
		const y2 = b.y;
		const number = e.label ? ++numbered : null;
		if (b.row === a.row + 1) return {
			number,
			path: `M${x1} ${y1}L${x2} ${y2}`,
			mark: {
				x: (x1 + x2) / 2,
				y: (y1 + y2) / 2
			}
		};
		const lane = PAD + inner + LANE * ++lanes;
		const down = y1 + GAP_Y / 4;
		const up = y2 - GAP_Y / 4;
		return {
			number,
			path: `M${x1} ${y1}V${down}H${lane}V${up}H${x2}V${y2}`,
			mark: {
				x: lane,
				y: (down + up) / 2
			}
		};
	});
	return {
		width: 32 + inner + (lanes ? LANE * lanes + 10 : 0),
		height: 32 + rows.length * 112 - GAP_Y,
		nodes: [...at.values()],
		edges: drawn
	};
}
// src/components/Blocks.astro
createAstro("https://astro.build");
var $$Blocks = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Blocks;
	const { section } = Astro.props;
	const { blockType: type, data = {}, body = "" } = section;
	const img = (id, alt, caption = "") => ({
		src: `/media/${id}`,
		alt,
		caption
	});
	return renderTemplate`${type === "rich_text" && renderTemplate`${maybeRenderHead($$result)}<div class="prose">${renderComponent($$result, "Prose", $$Prose, { "text": body })}</div>`}${type === "statement" && renderTemplate`<p class="statement">${data.text}</p>`}${type === "image" && (() => {
		const i = img(data.mediaId, data.alt, data.caption);
		return renderTemplate`<figure class="block-fig"><img${addAttribute(i.src, "src")}${addAttribute(i.alt, "alt")} loading="lazy" data-lightbox${addAttribute(i.caption, "data-caption")} width="1200" height="675">${i.caption && renderTemplate`<figcaption>${i.caption}</figcaption>`}</figure>`;
	})()}${type === "gallery" && renderTemplate`<ul class="gallery">${data.items.map((it) => renderTemplate`<li><figure><img${addAttribute(`/media/${it.mediaId}`, "src")}${addAttribute(it.alt, "alt")} loading="lazy" data-lightbox${addAttribute(section.id, "data-group")}${addAttribute(it.caption, "data-caption")} width="640" height="360">${it.caption && renderTemplate`<figcaption>${it.caption}</figcaption>`}</figure></li>`)}</ul>`}${type === "video" && data.mediaId && renderTemplate`<figure class="block-fig video-player"><video controls preload="none" playsinline width="1280" height="720"${addAttribute(data.posterMediaId ? `/media/${data.posterMediaId}` : void 0, "poster")}><source${addAttribute(`/media/${data.mediaId}`, "src")} type="video/mp4"><a${addAttribute(`/media/${data.mediaId}`, "href")}>Download the video</a></video>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "video" && !data.mediaId && renderTemplate`<figure class="block-fig video-card">${data.posterMediaId && renderTemplate`<img${addAttribute(`/media/${data.posterMediaId}`, "src")} alt="" loading="lazy" width="1200" height="675">`}<figcaption><a class="btn btn-primary"${addAttribute(data.url, "href")} rel="noopener noreferrer" target="_blank">Watch video</a>${data.caption && renderTemplate`<span class="muted"> ${data.caption}</span>`}</figcaption></figure>`}${type === "audio" && renderTemplate`<figure class="block-fig audio-player"><audio controls preload="none"><source${addAttribute(`/media/${data.mediaId}`, "src")} type="audio/mp4"><a${addAttribute(`/media/${data.mediaId}`, "href")}>Download the audio</a></audio>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "document" && renderTemplate`<figure class="block-fig document-link"><a class="btn"${addAttribute(`/media/${data.mediaId}`, "href")}${addAttribute(`Download document: ${data.title}`, "aria-label")}>Download ${data.title}</a>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "model" && renderTemplate`<figure class="block-fig model-link"><a class="btn"${addAttribute(`/media/${data.mediaId}/viewer`, "href")} rel="noopener noreferrer" target="_blank"${addAttribute(`Open 3D model: ${data.alt}`, "aria-label")}>Open interactive 3D model</a>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "before_after" && renderTemplate`<figure class="ba" data-ba><div class="ba-stage"><img class="ba-after"${addAttribute(`/media/${data.afterMediaId}`, "src")}${addAttribute(data.afterAlt, "alt")} loading="lazy" width="1200" height="675"><img class="ba-before"${addAttribute(`/media/${data.beforeMediaId}`, "src")}${addAttribute(data.beforeAlt, "alt")} loading="lazy" width="1200" height="675"></div><label class="ba-label">Before / after<input type="range" min="0" max="100" value="50" data-ba-range aria-label="Reveal before image"></label>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "code" && renderTemplate`<figure class="code-block"><pre tabindex="0"><code${addAttribute(data.language || void 0, "data-lang")}>${data.code}</code></pre>${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`}${type === "metrics" && renderTemplate`<dl class="metrics">${data.items.map((m) => renderTemplate`<div><dt>${m.label}</dt><dd>${m.value}</dd><dd class="muted src">Source: ${m.source}</dd></div>`)}</dl>`}${type === "timeline" && renderTemplate`<ol class="timeline">${data.items.map((t) => renderTemplate`<li><strong>${t.label}</strong><span>${t.text}</span></li>`)}</ol>`}${type === "quote" && renderTemplate`<blockquote class="quote"><p>${data.text}</p>${data.attribution && renderTemplate`<footer>— ${data.attribution}</footer>`}</blockquote>`}${type === "callout" && renderTemplate`<aside${addAttribute(`callout callout-${data.tone}`, "class")} role="note"><p>${data.text}</p></aside>`}${type === "architecture_diagram" && (() => {
		const d = layoutDiagram(data.nodes, data.edges);
		const label = (id) => data.nodes.find((n) => n.id === id)?.label;
		const arrow = `arrow-${section.id}`;
		return renderTemplate`<figure class="arch"><div class="arch-scroll" tabindex="0" role="region" aria-label="Architecture diagram"><svg class="arch-svg"${addAttribute(`0 0 ${d.width} ${d.height}`, "viewBox")}${addAttribute(d.width, "width")}${addAttribute(d.height, "height")} aria-hidden="true"><defs><marker${addAttribute(arrow, "id")} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="arch-head" d="M0 0L10 5L0 10z"></path></marker></defs>${d.edges.map((e) => renderTemplate`<path class="arch-line"${addAttribute(e.path, "d")}${addAttribute(`url(#${arrow})`, "marker-end")}></path>`)}${d.nodes.map((n) => renderTemplate`<g><rect class="arch-box"${addAttribute(n.x, "x")}${addAttribute(n.y, "y")}${addAttribute(n.w, "width")}${addAttribute(n.h, "height")} rx="8"></rect><text class="arch-text" text-anchor="middle">${n.lines.map((line, i) => renderTemplate`<tspan${addAttribute(n.x + n.w / 2, "x")}${addAttribute(n.y + n.h / 2 + (i - (n.lines.length - 1) / 2) * 16 + 4, "y")}>${line}</tspan>`)}</text></g>`)}${d.edges.map((e) => e.number && renderTemplate`<g><circle class="arch-mark"${addAttribute(e.mark.x, "cx")}${addAttribute(e.mark.y, "cy")} r="9"></circle><text class="arch-num"${addAttribute(e.mark.x, "x")}${addAttribute(e.mark.y + 4, "y")} text-anchor="middle">${e.number}</text></g>`)}</svg></div><ul class="arch-nodes sr-only" aria-label="Components">${data.nodes.map((n) => renderTemplate`<li>${n.label}</li>`)}</ul>${data.edges.length > 0 && renderTemplate`<ul class="arch-edges" aria-label="Connections">${data.edges.map((e, i) => renderTemplate`<li>${d.edges[i].number && renderTemplate`<strong>${d.edges[i].number}. </strong>`}${label(e.from)} → ${label(e.to)}${e.label && renderTemplate`<span class="muted"> (${e.label})</span>`}</li>`)}</ul>`}${data.caption && renderTemplate`<figcaption>${data.caption}</figcaption>`}</figure>`;
	})()}${type === "link_list" && renderTemplate`<ul class="link-list">${data.items.map((l) => renderTemplate`<li><a${addAttribute(l.url, "href")} rel="noopener noreferrer" target="_blank">${l.label}</a></li>`)}</ul>`}${renderScript($$result, "/src/components/Blocks.astro?astro&type=script&index=0&lang.ts")}`;
}, "/src/components/Blocks.astro", void 0);
// src/components/ProjectView.astro
createAstro("https://astro.build");
var $$ProjectView = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$ProjectView;
	const { project: p, related = [], sections = [], releases = [], preview = false } = Astro.props;
	const [label, tip] = STATUS[p.lifecycleStatus] ?? [p.lifecycleStatus, ""];
	const paras = (p.description || "").split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
	const STAGE_TYPES = [
		"video",
		"before_after",
		"image",
		"gallery"
	];
	const stage = p.layout === "CASE_STUDY" ? null : sections.find((s) => STAGE_TYPES.includes(s.blockType)) ?? null;
	const rest = stage ? sections.filter((s) => s.id !== stage.id) : sections;
	const quick = p.layout === "QUICK_DEMO";
	const lab = p.layout === "LAB_EXPERIMENT";
	const hasNarrative = paras.length > 0 || rest.length > 0;
	return renderTemplate`${maybeRenderHead($$result)}<article${addAttribute(`project layout-${p.layout}`, "class")}${addAttribute(p.id, "data-project-id")} data-section-reveal>${quick && (stage ? renderTemplate`<section class="demo-stage" aria-label="Demonstration">${renderComponent($$result, "Blocks", $$Blocks, { "section": stage })}</section>` : p.coverUrl ? renderTemplate`<figure class="demo-stage"><img${addAttribute(p.coverUrl, "src")}${addAttribute(srcset(p.coverUrl), "srcset")} sizes="(min-width: 1200px) 1200px, 100vw"${addAttribute(`${p.name} cover`, "alt")} width="1200" height="675" class="cover" data-lightbox${addAttribute(p.name, "data-caption")}></figure>` : null)}${lab && renderTemplate`<section class="lab-stage" aria-label="Experiment stage">${stage ? renderTemplate`${renderComponent($$result, "Blocks", $$Blocks, { "section": stage })}` : p.coverUrl ? renderTemplate`<img${addAttribute(p.coverUrl, "src")}${addAttribute(srcset(p.coverUrl), "srcset")} sizes="100vw"${addAttribute(`${p.name} cover`, "alt")} width="1600" height="900" class="cover" data-lightbox${addAttribute(p.name, "data-caption")}>` : renderTemplate`<div class="lab-void" aria-hidden="true"></div>`}<p class="lab-flag" role="note"><span class="badge"${addAttribute(p.lifecycleStatus, "data-status")}>Prototype</span> Experiment, not a finished product.</p></section>`}<header${addAttribute(`project-head ${quick ? "demo-head" : lab ? "lab-head" : "case-head"}`, "class")}><nav class="project-breadcrumb" aria-label="Breadcrumb"><a href="/projects">Projects</a><span aria-hidden="true">/</span><span aria-current="page">${p.name}</span></nav><span class="badge"${addAttribute(p.lifecycleStatus, "data-status")}${addAttribute(tip, "title")}>${label}</span>${TYPE_LABEL[p.projectType] && !(p.isExperimental && p.projectType === "EXPERIMENT") && renderTemplate`<span class="badge ml-half" title="Project type">${TYPE_LABEL[p.projectType]}</span>`}${preview && renderTemplate`<span class="badge ml-half">Draft preview</span>`}${p.isRestricted && renderTemplate`<span class="badge ml-half" title="Restricted collection">Restricted</span>`}${p.demoClass && renderTemplate`<span class="badge honesty ml-half" title="How this project is demonstrated">${DEMO_LABEL[p.demoClass]}</span>`}${p.isExperimental && renderTemplate`<span class="badge ml-half" title="Experimental: not a finished product">Experiment</span>`}<h1 class="title-xl">${p.name}</h1><p class="muted prose">${p.summary}</p><p class="tech mt-half">${p.technologies.join(" · ")}</p><div class="cluster mt-125">${!p.isRestricted && renderTemplate`<button type="button" class="btn"${addAttribute(p.id, "data-star-id")}${addAttribute(p.name, "data-star-name")}${addAttribute(p.slug, "data-star-slug")} aria-pressed="false"${addAttribute(`Star ${p.name}`, "aria-label")} title="Star"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7z"></path></svg></button>`}${!preview && renderTemplate`<button type="button" class="btn btn-primary" id="open-inquiry" aria-label="Request a similar build" title="Request a similar build">Request a similar build</button>`}${!preview && !p.isRestricted && renderTemplate`<button type="button" class="btn" data-share${addAttribute(p.name, "data-share-title")}${addAttribute(`Share ${p.name}`, "aria-label")} title="Share">Share</button>`}${p.externalUrl && renderTemplate`<a${addAttribute(quick ? "btn btn-primary" : "btn", "class")}${addAttribute(p.externalUrl, "href")} rel="noopener noreferrer" target="_blank">${quick ? "Launch" : "Visit"}</a>`}</div></header>${!quick && !lab && p.layout === "LAB_EXPERIMENT" && renderTemplate`<p class="callout callout-warning" role="note">Prototype. This is an experiment, not a finished product.</p>`}${!quick && !lab && p.coverUrl && renderTemplate`<figure class="hero-media"><img${addAttribute(p.coverUrl, "src")}${addAttribute(srcset(p.coverUrl), "srcset")} sizes="(min-width: 1200px) 1200px, 100vw"${addAttribute(`${p.name} cover`, "alt")} width="1200" height="675" class="cover" data-lightbox${addAttribute(p.name, "data-caption")}></figure>`}${quick && hasNarrative ? renderTemplate`<details class="more-narrative"><summary>Read the full write-up</summary>${paras.length > 0 && renderTemplate`<div class="prose">${paras.map((t) => renderTemplate`<p>${t}</p>`)}</div>`}${rest.map((s) => renderTemplate`<section class="case-section"${addAttribute(`section-${s.id}`, "id")}${addAttribute(`h-${s.id}`, "aria-labelledby")}><h2${addAttribute(`h-${s.id}`, "id")}>${s.heading}</h2>${renderComponent($$result, "Blocks", $$Blocks, { "section": s })}</section>`)}</details>` : renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`${paras.length > 0 && renderTemplate`<div class="prose">${paras.map((t) => renderTemplate`<p>${t}</p>`)}</div>`}${rest.length > 2 && renderTemplate`<nav class="section-index" aria-label="On this page"><ul>${rest.map((s) => renderTemplate`<li><a${addAttribute(`#section-${s.id}`, "href")}>${s.heading}</a></li>`)}</ul></nav>`}${rest.map((s) => renderTemplate`<section class="case-section"${addAttribute(`section-${s.id}`, "id")}${addAttribute(`h-${s.id}`, "aria-labelledby")}><h2${addAttribute(`h-${s.id}`, "id")}>${s.heading}</h2>${renderComponent($$result, "Blocks", $$Blocks, { "section": s })}</section>`)}` })}`}${p.embed && !preview && renderTemplate`<section class="embed" aria-labelledby="embed-h" data-embed${addAttribute(p.embed.url, "data-url")}${addAttribute(p.embed.allowed ? "yes" : "no", "data-allowed")}><h2 id="embed-h">Live preview</h2>${p.embed.allowed && renderTemplate`<button type="button" class="btn btn-primary" data-embed-load hidden>Load preview from ${p.embed.host}</button>`}<p class="muted" role="status" data-embed-status>${p.embed.allowed ? "The preview runs on another site." : "This preview is blocked because its domain is not on the allowed list."}</p><p>Blank or not working? <a${addAttribute(p.embed.url, "href")} target="_blank" rel="noopener noreferrer">Open it in a new tab</a></p></section>`}${!p.isRestricted && !preview && renderTemplate`<div class="reactions-row">${renderComponent($$result, "Reactions", $$Reactions, {
		"type": "PROJECT",
		"id": p.id,
		"counts": p.reactions
	})}</div>`}${releases.length > 0 && renderTemplate`<section class="case-section" aria-labelledby="versions"><h2 id="versions">Version history</h2>${renderComponent($$result, "ReleaseList", $$ReleaseList, { "releases": releases })}</section>`}${related.length > 0 && renderTemplate`<section aria-labelledby="rel"><h2 id="rel" class="muted eyebrow">Try next</h2><ul class="grid">${related.map((r) => renderTemplate`${renderComponent($$result, "ProjectCard", $$ProjectCard, { "p": r })}`)}</ul></section>`}</article>${renderScript($$result, "/src/components/ProjectView.astro?astro&type=script&index=0&lang.ts")}`;
}, "/src/components/ProjectView.astro", void 0);
export { $$ProjectView as t };
