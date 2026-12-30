import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { h as createComponent } from "./Base_DEGP0geg.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
// src/components/Reactions.astro
createAstro("https://astro.build");
var $$Reactions = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Reactions;
	const { type, id, counts = {
		thumbsUp: 0,
		fire: 0
	} } = Astro.props;
	return renderTemplate`${maybeRenderHead($$result)}<div class="reactions" data-reactions${addAttribute(type, "data-target-type")}${addAttribute(id, "data-target-id")} role="group" aria-label="Reactions"><button type="button" class="pill" data-react="THUMBS_UP" aria-pressed="false" aria-label="Thumbs up"><span aria-hidden="true">👍</span> <span data-count>${counts.thumbsUp}</span></button><button type="button" class="pill" data-react="FIRE" aria-pressed="false" aria-label="Fire"><span aria-hidden="true">🔥</span> <span data-count>${counts.fire}</span></button></div>`;
}, "/src/components/Reactions.astro", void 0);
export { $$Reactions as t };
