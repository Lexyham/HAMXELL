import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import "./compiler_BzTQfCKO.mjs";
import { h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
// src/pages/terms.astro
var terms_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Terms,
	file: () => $$file,
	url: () => $$url
});
var $$Terms = createComponent(($$result, $$props, $$slots) => {
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Terms — HAMXELL",
		"description": "Terms for using this site."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section prose legal-page" data-section-reveal><h1 class="title-lg">Terms</h1><p class="muted"><time datetime="2026-12-28">Updated: 28 December 2026</time></p><p class="notice-draft" role="note">Draft: pending the owner's final review.</p><h2 class="eyebrow mt-15">Use of the site</h2><p>The site shows projects, tools and experiments. Each project is labelled with its real status, and prototypes or concepts may not work as described.</p><h2 class="eyebrow mt-15">No warranty</h2><p>Everything is provided as it stands, without warranties of any kind. Nothing here is professional advice.</p><h2 class="eyebrow mt-15">Restricted collection</h2><p>Access to the restricted collection requires an acknowledgment that you are responsible for your own actions and use of anything you find there, that you have read its risks and disclaimers, and that you are at least 18 years old. The age statement is a declaration and is not verified.</p><h2 class="eyebrow mt-15">Content</h2><p>Project names, text and images belong to their owner unless stated otherwise. Please do not reuse them without permission.</p><h2 class="eyebrow mt-15">Inquiries</h2><p>Sending an inquiry does not create a contract or an obligation to reply.</p></section>` })}`;
}, "/src/pages/terms.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/terms.astro";
var $$url = "/terms";
// \0virtual:astro:page:src/pages/terms@_@astro
var page = () => terms_exports;
export { page };
