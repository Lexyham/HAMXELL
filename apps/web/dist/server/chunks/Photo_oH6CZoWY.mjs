import { f as renderTemplate, p as maybeRenderHead, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { h as createComponent } from "./Base_DEGP0geg.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
// src/components/Photo.astro
createAstro("https://astro.build");
var $$Photo = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Photo;
	const files = /* #__PURE__ */ Object.assign({});
	const { name, alt, ratio = "4 / 3", fallback } = Astro.props;
	const src = Object.entries(files).find(([path]) => path.split("/").pop().replace(/\.\w+$/, "") === name)?.[1] ?? fallback;
	return renderTemplate`${src ? renderTemplate`${maybeRenderHead($$result)}<img class="photo"${addAttribute(src, "src")}${addAttribute(alt, "alt")} loading="lazy"${addAttribute(`aspect-ratio:${ratio}`, "style")}>` : renderTemplate`<div class="photo photo-empty"${addAttribute(`aspect-ratio:${ratio}`, "style")} role="img"${addAttribute(`Space for a photo: ${alt}`, "aria-label")}><span>${alt}<br>${name}</span></div>`}`;
}, "/src/components/Photo.astro", void 0);
export { $$Photo as t };
