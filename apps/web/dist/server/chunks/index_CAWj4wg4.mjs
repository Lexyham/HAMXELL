import { t as __exportAll } from "./rolldown-runtime_DDiSkeHB.mjs";
import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { a as api, d as safeNext, h as createComponent, t as $$Base } from "./Base_DEGP0geg.mjs";
// src/pages/restricted/index.astro
var restricted_exports = /* @__PURE__ */ __exportAll({
	default: () => $$Index,
	file: () => $$file,
	url: () => $$url
});
createAstro("https://astro.build");
var $$Index = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Index;
	const next = safeNext(Astro.url.searchParams.get("next"));
	const incomplete = Astro.url.searchParams.has("incomplete");
	const { body } = await api("/api/v1/restricted/status", Astro.request);
	if (body?.data?.granted) return Astro.redirect(next);
	Astro.response.headers.set("Cache-Control", "private, no-store");
	Astro.response.headers.set("X-Robots-Tag", "noindex, nofollow");
	return renderTemplate`${renderComponent($$result, "Base", $$Base, {
		"title": "Restricted collection — HAMXELL",
		"description": "Acknowledgment required before viewing the restricted collection.",
		"noindex": true,
		"gateView": true
	}, { "default": ($$result) => renderTemplate`${maybeRenderHead($$result)}<section class="section gate page-intro" data-section-reveal aria-labelledby="gate-title"><h1 id="gate-title" class="title-lg">Restricted collection</h1><div class="prose notice"><p>This collection holds projects the owner does not list publicly. Some of them may be tools that can cause harm or legal trouble if they are misused.</p><h2 class="eyebrow mt-15">Risks and disclaimers</h2><ul class="bullets"><li>Information here is provided as it stands, without any warranty.</li><li>Nothing in this collection is advice, and being shown a project is not permission to use it.</li><li>You are solely responsible for how you use anything you find here, including compliance with the law where you live.</li><li>Prototypes and concepts are labelled honestly and may not work as described.</li></ul><h2 class="eyebrow mt-15">Your responsibilities</h2><p>Only continue if you accept the statements below. Your acknowledgment lasts for this browser session, for at most four hours, and ends if you return to the standard collection.</p><p class="muted">The age statement is a declaration. This site does not verify anyone's age.</p></div><form method="post" action="/api/v1/restricted/access" class="gate-form mt-15" data-gate-form><input type="hidden" name="next"${addAttribute(next, "value")}><fieldset><legend>All three are required</legend><label class="check"><input type="checkbox" name="responsibility" required><span>I understand that I am responsible for my actions and use of these tools.</span></label><label class="check"><input type="checkbox" name="risksRead" required><span>I have read and understood the risks and disclaimers presented here.</span></label><label class="check"><input type="checkbox" name="ageDeclaration" required><span>I confirm that I am at least 18 years old.</span></label></fieldset>${incomplete && renderTemplate`<p class="err" role="alert">All three statements must be selected before you can continue.</p>`}<div class="cluster"><button class="btn btn-primary" type="submit" data-gate-submit>Continue</button><a class="btn" href="/projects" data-gate-event="GATE_RETURN">Return to standard projects</a></div></form></section>` })}`;
}, "/src/pages/restricted/index.astro", void 0);
var $$file = "C:/hamxell/apps/web/src/pages/restricted/index.astro";
var $$url = "/restricted";
// \0virtual:astro:page:src/pages/restricted/index@_@astro
var page = () => restricted_exports;
export { page };
