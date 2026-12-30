import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
// src/pages/404.astro
var _404_exports = /* @__PURE__ */ __exportAll({
	default: () => $$404,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$404 = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$404;
	Astro.response.status = 404;
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Not found — HAMXELL",
		"noindex": true,
		"track": false
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro error-page" data-section-reveal><p class="eyebrow muted">404 · Not found</p><h1 class="title-xl">Page not found</h1><p class="muted my-1"><a href="/">Return home</a></p></section>` })}`;
}, "/src/pages/404.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/404.astro";
var $$url = "/404";
// \0virtual:astro:page:src/pages/404@_@astro
var page = () => _404_exports;
export { page };
