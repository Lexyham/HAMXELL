import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import "./compiler_BzTQfCKO.mjs";
import { h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
// src/pages/privacy.astro
var privacy_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Privacy,
	file: () => $$file,
	url: () => $$url
});
var $$Privacy = createComponent(($$result, $$props, $$slots) => {
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Privacy — HAMXELL",
		"description": "What this site collects and why."
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section prose legal-page" data-section-reveal><h1 class="title-lg">Privacy</h1><p class="muted"><time datetime="2026-12-28">Updated: 28 December 2026</time></p><p class="notice-draft" role="note">Draft: pending the owner's final review.</p><h2 class="eyebrow mt-15">Visiting</h2><p>The site sets no tracking cookies and no advertising identifiers. Basic usage counts (page views, project views, stars, inquiry opens) are recorded without your IP address. If the network that delivers this site reports your country, the two-letter country code is kept with the count. Each count carries a hash of a random per-tab identifier and your browser family, mixed with a salt that changes every day, so activity cannot be followed from one day to the next. If your browser sends Do Not Track, nothing is recorded.</p><h2 class="eyebrow mt-15">Starred projects</h2><p>Stars are kept only in your own browser storage. They are sent to the site only if you include them in an inquiry.</p><h2 class="eyebrow mt-15">Inquiries</h2><p>If you send an inquiry, the site stores your name, email address, message, the project you were viewing and any starred projects you chose to include. Only the site owner can read them. The owner may reply by email. Do not include secrets or sensitive personal information in a message.</p><h2 class="eyebrow mt-15">Restricted collection</h2><p>Continuing past the acknowledgment page sets one session cookie that is only used to remember that you acknowledged it. It expires when you close the browser or after four hours, whichever comes first, and it is removed if you return to the standard collection. The server keeps an identifier and expiry time for it, nothing about you.</p><h2 class="eyebrow mt-15">Retention</h2><p>Inquiries are kept until the owner deletes them. Individual usage records are deleted after 400 days; anonymous daily totals are kept.</p><h2 class="eyebrow mt-15">Your requests</h2><p>To see or delete an inquiry you sent, contact the owner through the inquiry form and mention the email address you used.</p></section>` })}`;
}, "/src/pages/privacy.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/privacy.astro";
var $$url = "/privacy";
// \0virtual:astro:page:src/pages/privacy@_@astro
var page = () => privacy_exports;
export { page };
