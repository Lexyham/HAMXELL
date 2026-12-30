import { f as renderTemplate, i as Fragment, p as maybeRenderHead, r as renderComponent } from "./server_CpDQB-jQ.mjs";
import { h as createComponent } from "./Base_DEGP0geg.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
// src/components/CollectionSwitch.astro
createAstro("https://astro.build");
var $$CollectionSwitch = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$CollectionSwitch;
	const { current = "standard" } = Astro.props;
	return renderTemplate`${maybeRenderHead($$result)}<div class="switch" role="group" aria-label="Project collection">${current === "standard" ? renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`<span class="switch-item" aria-current="true">Standard</span><a class="switch-item" href="/restricted/projects" data-gate-event="GATE_SWITCH" aria-label="Restricted projects, acknowledgment required" title="Restricted projects: acknowledgment required first"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg><span>Restricted</span></a>` })}` : renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`<form method="post" action="/api/v1/restricted/leave"><button class="switch-item" type="submit" data-gate-event="GATE_RETURN" title="Return to the standard collection and end restricted access">Standard</button></form><span class="switch-item" aria-current="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg><span>Restricted</span></span>` })}`}</div>`;
}, "/src/components/CollectionSwitch.astro", void 0);
export { $$CollectionSwitch as t };
