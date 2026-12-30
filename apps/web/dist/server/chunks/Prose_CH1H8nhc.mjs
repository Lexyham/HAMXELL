import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { h as createComponent, l as proseBlocks } from "./Base_DEGP0geg.mjs";
// src/components/Prose.astro
createAstro("https://astro.build");
var $$Prose = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Prose;
	const { text = "" } = Astro.props;
	const blocks = proseBlocks(text);
	return renderTemplate`${blocks.map((b) => b.type === "code" ? renderTemplate`${maybeRenderHead($$result)}<figure class="code-block"><pre tabindex="0"><code${addAttribute(b.lang || void 0, "data-lang")}>${b.text}</code></pre></figure>` : renderTemplate`<p>${b.text}</p>`)}`;
}, "/src/components/Prose.astro", void 0);
export { $$Prose as t };
