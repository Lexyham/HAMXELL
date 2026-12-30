import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import "./compiler_BzTQfCKO.mjs";
import { h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
import { t as $$InquiryDrawer } from "./InquiryDrawer_Sh_d6-5A.mjs";
// src/pages/contact.astro
var contact_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Contact,
	file: () => $$file,
	url: () => $$url
});
var $$Contact = createComponent(($$result, $$props, $$slots) => {
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Contact — HAMXELL",
		"description": "Start a conversation about a build."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section page-intro contact-page" data-section-reveal><p class="eyebrow muted">Contact</p><h1 class="title-xl">Let’s build something.</h1><p class="muted prose my-15">Tell me what you need. Your message goes straight to the owner’s private inbox.</p><button class="btn btn-primary" type="button" id="open-inquiry">Send an inquiry</button></section>${renderComponent($$result, "InquiryDrawer", $$InquiryDrawer, {})}` })}`;
}, "/src/pages/contact.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/contact.astro";
var $$url = "/contact";
// \0virtual:astro:page:src/pages/contact@_@astro
var page = () => contact_exports;
export { page };
