import { _ as InvalidComponentArgs, t as AstroError } from "./errors_B7r_pwuP.mjs";
import { f as renderTemplate, h as createRenderInstruction, i as Fragment, l as renderSlot, m as renderHead, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
// ../../node_modules/@astrojs/runtime/dist/internal/server/astro-component.js
function baseCreateComponent(cb, moduleId, propagation) {
	const name = moduleId?.split("/").pop()?.replace(".astro", "") ?? "";
	const fn = function(result, props, slots) {
		if (arguments.length !== 3 || !result || typeof result !== "object") throw new AstroError({
			...InvalidComponentArgs,
			message: InvalidComponentArgs.message(name)
		});
		return cb(result, props, slots);
	};
	Object.defineProperty(fn, "name", {
		value: name,
		writable: false
	});
	fn.isAstroComponentFactory = true;
	fn.moduleId = moduleId;
	fn.propagation = propagation;
	return fn;
}
function createComponentWithOptions(opts) {
	return baseCreateComponent(opts.factory, opts.moduleId, opts.propagation);
}
function createComponent(arg1, moduleId, propagation) {
	if (typeof arg1 === "function") return baseCreateComponent(arg1, moduleId, propagation);
	else return createComponentWithOptions(arg1);
}
// ../../node_modules/@astrojs/runtime/dist/internal/server/render/script.js
/**
* Relies on the `renderScript: true` compiler option
* @experimental
*/
async function renderScript(result, id) {
	const inlined = result.inlinedScripts.get(id);
	let content = "";
	if (inlined != null) {
		if (inlined) content = `<script type="module">${inlined}<\/script>`;
	} else {
		const resolved = await result.resolve(id);
		content = `<script type="module" src="${result.userAssetsBase ? (result.base === "/" ? "" : result.base) + result.userAssetsBase : ""}${resolved}"><\/script>`;
	}
	return createRenderInstruction({
		type: "script",
		id,
		content
	});
}
// ../../shared/branding/logo.js
var RADIUS = .855;
var H_PATHS = [
	"M-2.521,1.531 -2.521,1.561 -1.611,2.101 -1.401,2.191 -1.171,2.221 -1.031,2.201 -0.911,2.161 -0.761,2.071 -0.651,1.961 -0.551,1.801 -0.501,1.641 -0.491,1.571 -0.491,1.441 -0.511,1.351 -0.501,1.331 -0.391,1.381 0.119,1.691 0.159,1.651 0.309,1.381 -1.261,0.441 -1.551,0.281 -1.681,0.191 -1.751,0.161 -1.921,0.431 -1.941,0.491 -1.011,1.051 -0.911,1.151 -0.851,1.261 -0.831,1.331 -0.831,1.481 -0.881,1.621 -1.001,1.751 -1.081,1.791 -1.161,1.811 -1.311,1.801 -1.401,1.761 -2.301,1.211 -2.341,1.221 -2.381,1.311Z",
	"M1.419,-0.309 1.379,-0.269 1.239,-0.009 0.789,0.721 0.199,1.731 0.529,1.931 0.689,1.681 1.079,1.011 1.199,0.881 1.309,0.821 1.389,0.801 1.569,0.811 1.679,0.861 1.789,0.961 1.839,1.051 1.859,1.111 1.849,1.311 1.349,2.161 1.259,2.291 1.269,2.311 1.339,2.341 1.419,2.401 1.509,2.441 1.579,2.491 1.609,2.491 2.199,1.501 2.259,1.321 2.269,1.101 2.229,0.931 2.169,0.811 2.089,0.701 1.959,0.591 1.819,0.521 1.679,0.481 1.469,0.481 1.409,0.501 1.389,0.491 1.739,-0.099 1.709,-0.139Z",
	"M-0.121,-1.699 -0.291,-1.409 -0.271,-1.389 0.829,-0.749 1.419,-0.389 1.439,-0.389 1.449,-0.369 1.749,-0.189 1.779,-0.189 1.799,-0.209 1.979,-0.519 1.819,-0.629 1.059,-1.069 0.939,-1.169 0.859,-1.299 0.829,-1.429 0.849,-1.589 0.899,-1.699 1.009,-1.809 1.079,-1.849 1.169,-1.869 1.289,-1.869 1.409,-1.819 2.379,-1.239 2.409,-1.239 2.529,-1.449 2.599,-1.549 2.599,-1.579 1.539,-2.199 1.399,-2.249 1.289,-2.269 1.129,-2.269 0.929,-2.219 0.759,-2.119 0.639,-1.999 0.549,-1.849 0.509,-1.729 0.499,-1.669 0.509,-1.389 0.499,-1.379 0.359,-1.449 -0.061,-1.709 -0.101,-1.719Z",
	"M-1.581,-2.519 -2.181,-1.499 -2.231,-1.329 -2.241,-1.149 -2.221,-1.019 -2.171,-0.879 -2.071,-0.729 -1.961,-0.629 -1.821,-0.549 -1.701,-0.509 -1.531,-0.489 -1.431,-0.509 -1.381,-0.499 -1.381,-0.479 -1.721,0.081 -1.711,0.111 -1.411,0.291 -0.821,-0.699 -0.791,-0.729 -0.721,-0.869 -0.271,-1.589 -0.181,-1.769 -0.501,-1.959 -0.521,-1.949 -1.071,-1.029 -1.191,-0.899 -1.301,-0.839 -1.441,-0.819 -1.521,-0.829 -1.641,-0.879 -1.761,-0.989 -1.811,-1.079 -1.831,-1.159 -1.821,-1.329 -1.771,-1.439 -1.291,-2.239 -1.231,-2.319 -1.281,-2.369 -1.511,-2.499Z"
];
var ARC_PATHS = [
	"M-1.441,2.391 -1.441,2.621 -1.391,2.891 -1.261,3.201 -1.111,3.421 -0.911,3.621 -0.691,3.771 -0.501,3.861 -0.381,3.901 -0.121,3.951 0.169,3.951 0.439,3.901 0.759,3.771 0.969,3.631 1.179,3.431 1.329,3.221 1.449,2.971 1.499,2.811 1.529,2.611 1.499,2.591 1.189,2.491 1.169,2.521 1.159,2.741 1.109,2.911 0.979,3.151 0.779,3.361 0.549,3.511 0.329,3.591 0.179,3.621 -0.091,3.621 -0.251,3.591 -0.521,3.481 -0.681,3.371 -0.851,3.201 -0.941,3.071 -1.051,2.801 -1.071,2.681 -1.071,2.391 -1.061,2.381 -1.071,2.341 -1.321,2.341 -1.421,2.321Z",
	"M-2.401,-1.409 -2.501,-1.409 -2.511,-1.419 -2.721,-1.409 -3.001,-1.349 -3.281,-1.229 -3.491,-1.089 -3.681,-0.909 -3.761,-0.809 -3.871,-0.629 -3.981,-0.359 -4.031,-0.129 -4.041,0.091 -4.001,0.401 -3.901,0.691 -3.771,0.911 -3.571,1.141 -3.331,1.321 -3.051,1.451 -2.821,1.511 -2.741,1.521 -2.661,1.511 -2.601,1.271 -2.561,1.181 -2.581,1.161 -2.711,1.161 -2.841,1.141 -3.031,1.081 -3.241,0.961 -3.411,0.811 -3.561,0.601 -3.661,0.361 -3.701,0.131 -3.691,-0.109 -3.621,-0.369 -3.551,-0.509 -3.441,-0.669 -3.251,-0.849 -3.011,-0.989 -2.811,-1.049 -2.641,-1.069 -2.421,-1.059 -2.411,-1.049 -2.391,-1.279 -2.361,-1.389Z",
	"M2.769,-1.469 2.719,-1.469 2.699,-1.449 2.689,-1.379 2.609,-1.129 2.899,-1.079 3.119,-0.979 3.319,-0.829 3.429,-0.709 3.559,-0.509 3.649,-0.279 3.679,-0.099 3.679,0.101 3.649,0.271 3.579,0.461 3.519,0.571 3.409,0.721 3.199,0.911 2.969,1.031 2.849,1.071 2.729,1.091 2.449,1.081 2.419,1.321 2.389,1.421 2.399,1.441 2.639,1.451 2.969,1.391 3.269,1.261 3.439,1.151 3.679,0.921 3.789,0.771 3.929,0.491 3.999,0.221 4.009,-0.149 3.979,-0.329 3.899,-0.579 3.819,-0.739 3.729,-0.879 3.529,-1.099 3.299,-1.269 3.029,-1.399Z",
	"M-1.531,-2.669 -1.521,-2.609 -1.451,-2.609 -1.181,-2.559 -1.141,-2.859 -1.081,-3.029 -0.981,-3.209 -0.781,-3.429 -0.571,-3.569 -0.371,-3.649 -0.131,-3.689 0.029,-3.689 0.269,-3.649 0.459,-3.569 0.609,-3.479 0.809,-3.289 0.909,-3.149 1.009,-2.919 1.049,-2.729 1.049,-2.499 1.029,-2.419 1.039,-2.399 1.169,-2.409 1.289,-2.389 1.409,-2.389 1.419,-2.449 1.409,-2.739 1.349,-3.009 1.229,-3.279 1.069,-3.509 0.859,-3.709 0.659,-3.839 0.399,-3.949 0.109,-4.009 -0.201,-4.009 -0.461,-3.959 -0.631,-3.899 -0.771,-3.829 -0.941,-3.719 -1.191,-3.479 -1.331,-3.279 -1.421,-3.099 -1.481,-2.929Z"
];
var WORD_PATHS = [
	"M2.969,1.894 2.828,2.036 2.767,2.218 3.03,2.278 3.07,2.177 3.151,2.096 3.313,2.036 3.434,2.036 3.555,2.076 3.656,2.177 3.676,2.379 3.555,2.44 3.131,2.48 2.868,2.581 2.767,2.682 2.707,2.823 2.707,3.046 2.767,3.187 2.868,3.288 2.99,3.349 3.272,3.389 3.555,3.288 3.676,3.147 3.717,3.349 3.898,3.328 3.979,3.349 3.979,2.258 3.959,2.137 3.898,2.016 3.717,1.854 3.515,1.793 3.252,1.793ZM3.697,2.642 3.697,2.803 3.656,2.945 3.515,3.086 3.353,3.147 3.212,3.147 3.091,3.106 3.03,3.046 2.99,2.965 2.99,2.884 3.091,2.743 3.252,2.682 3.495,2.662 3.616,2.621Z",
	"M4.525,1.834 4.525,3.349 4.727,3.349 4.747,3.328 4.807,3.349 4.807,2.379 4.888,2.157 5.05,2.056 5.211,2.056 5.292,2.096 5.393,2.238 5.393,3.349 5.595,3.328 5.676,3.349 5.696,2.278 5.736,2.197 5.918,2.056 6.14,2.076 6.261,2.218 6.261,3.328 6.282,3.349 6.564,3.328 6.564,2.218 6.504,2.016 6.383,1.874 6.181,1.793 5.999,1.793 5.817,1.854 5.696,1.955 5.635,2.056 5.595,1.975 5.474,1.854 5.312,1.793 5.07,1.814 4.949,1.874 4.828,2.016 4.807,1.834Z",
	"M6.968,1.834 7.069,1.935 7.473,2.561 6.968,3.308 6.968,3.349 7.291,3.349 7.655,2.803 7.695,2.823 7.998,3.328 8.321,3.328 8.342,3.349 7.837,2.581 8.321,1.834 7.978,1.834 7.675,2.319 7.594,2.258 7.332,1.834Z",
	"M9.21,1.793 8.948,1.894 8.766,2.056 8.645,2.319 8.624,2.763 8.766,3.106 8.887,3.227 9.19,3.369 9.533,3.369 9.796,3.248 9.917,3.126 9.998,2.985 9.715,2.904 9.574,3.066 9.412,3.126 9.271,3.126 9.149,3.086 9.049,3.005 8.968,2.884 8.927,2.682 8.948,2.662 10.018,2.662 9.998,2.298 9.856,1.995 9.675,1.854 9.493,1.793ZM8.948,2.339 9.008,2.218 9.129,2.096 9.291,2.036 9.392,2.036 9.553,2.096 9.654,2.197 9.695,2.278 9.695,2.42 9.675,2.44 8.968,2.44Z",
	"M10.462,1.208 10.462,3.328 10.482,3.349 10.503,3.328 10.765,3.328 10.765,1.208Z",
	"M11.31,1.208 11.29,1.228 11.31,1.248 11.31,3.308 11.29,3.328 11.613,3.328 11.593,3.308 11.613,3.288 11.593,3.268 11.613,3.248 11.613,1.39 11.593,1.369 11.613,1.228 11.593,1.208Z"
];
var EMBLEM_BOX = "-4.15 -4.15 8.3 8.3";
var LOCKUP_BOX = "-4.15 -4.15 15.9 8.3";
// src/components/Emblem.astro
createAstro("https://astro.build");
var $$Emblem = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Emblem;
	const { size = 120, label = "", class: extra = "" } = Astro.props;
	return renderTemplate`${maybeRenderHead($$result)}<svg${addAttribute(`emblem ${extra}`.trim(), "class")}${addAttribute(size, "width")}${addAttribute(size, "height")}${addAttribute(EMBLEM_BOX, "viewBox")}${addAttribute(label ? "img" : void 0, "role")}${addAttribute(label || void 0, "aria-label")}${addAttribute(label ? void 0 : "true", "aria-hidden")} focusable="false"><g class="arcs">${ARC_PATHS.map((d) => renderTemplate`<path class="logo-arc" fill-rule="evenodd"${addAttribute(d, "d")}></path>`)}</g>${H_PATHS.map((d) => renderTemplate`<path class="logo-h" fill-rule="evenodd"${addAttribute(d, "d")}></path>`)}<circle class="core"${addAttribute(RADIUS, "r")}></circle></svg>`;
}, "/src/components/Emblem.astro", void 0);
// src/components/PageIntro.astro
createAstro("https://astro.build");
var $$PageIntro = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$PageIntro;
	const { path } = Astro.props;
	const word = {
		"/projects": "Work",
		"/about": "Studio",
		"/capabilities": "Services",
		"/lab": "Lab",
		"/contact": "Hello"
	}[path];
	const image = {
		"/about": "about-collage-01",
		"/capabilities": "about-collage-02",
		"/lab": "about-collage-03",
		"/contact": "about-collage-02"
	}[path] ?? "home-editorial-01";
	return renderTemplate`${word && renderTemplate`${maybeRenderHead($$result)}<div class="hx-intro" aria-hidden="true"><p>${[...word].map((c, i) => renderTemplate`<span${addAttribute(`--i:${i}`, "style")}>${c}</span>`)}</p>${!["/about", "/capabilities"].includes(path) && renderTemplate`<img${addAttribute(`/placeholders/${image}-placeholder.svg`, "src")} alt="" width="1600" height="900">`}</div>`}`;
}, "/src/components/PageIntro.astro", void 0);
// src/components/Lockup.astro
createAstro("https://astro.build");
var $$Lockup = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Lockup;
	const { tagline = false, class: extra = "" } = Astro.props;
	return renderTemplate`${maybeRenderHead($$result)}<div${addAttribute(`lockup-block ${extra}`.trim(), "class")}><span class="lockup" role="img" aria-label="HAMXELL"><svg${addAttribute(LOCKUP_BOX, "viewBox")} aria-hidden="true" focusable="false">${ARC_PATHS.map((d) => renderTemplate`<path class="logo-arc" fill-rule="evenodd"${addAttribute(d, "d")}></path>`)}${H_PATHS.map((d) => renderTemplate`<path class="logo-h" fill-rule="evenodd"${addAttribute(d, "d")}></path>`)}<circle class="core"${addAttribute(RADIUS, "r")}></circle>${WORD_PATHS.map((d) => renderTemplate`<path class="logo-word" fill-rule="evenodd"${addAttribute(d, "d")}></path>`)}</svg></span>${tagline && renderTemplate`<p class="lockup-tag">One ecosystem. Multiple products. One identity.</p>`}</div>`;
}, "/src/components/Lockup.astro", void 0);
// src/lib/api.js
var base = () => process.env.INTERNAL_API_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 4321}`;
async function api(path, request) {
	const headers = { accept: "application/json" };
	const cookie = request?.headers.get("cookie");
	if (cookie) headers.cookie = cookie;
	try {
		const r = await fetch(base() + path, { headers });
		return {
			status: r.status,
			body: await r.json().catch(() => null)
		};
	} catch {
		return {
			status: 503,
			body: null
		};
	}
}
var DEFAULT_NEXT = "/restricted/projects";
var NEXT_PATTERN = /^\/(?:projects|restricted|journal)(?:[/?][\w\-./?=&%]*)?$/;
var safeNext = (value) => typeof value === "string" && !value.includes("//") && NEXT_PATTERN.test(value) ? value : DEFAULT_NEXT;
var gateUrl = (next) => `/restricted?next=${encodeURIComponent(next)}`;
var STATUS = {
	CONCEPT: ["Concept", "Idea or early planning only"],
	PROTOTYPE: ["Prototype", "Early working proof of concept, not a finished product"],
	IN_DEVELOPMENT: ["In development", "Actively being built, not yet released"],
	LIVE: ["Live", "Launched and accessible"],
	MAINTAINED: ["Maintained", "Live and receiving ongoing support"],
	RETIRED: ["Retired", "Discontinued, kept for reference"],
	ARCHIVED: ["Archived", "Shelved"]
};
var TYPE_LABEL = {
	OPEN_SOURCE: "Open source",
	COMMERCIAL: "Commercial product",
	CLIENT_WORK: "Client work",
	API: "API",
	INTERNAL_TOOL: "Internal tool",
	EXPERIMENT: "Experiment"
};
var DEMO_LABEL = {
	LIVE_WORKING_PRODUCT: "Live working product",
	CONTROLLED_PREVIEW: "Controlled preview",
	VIDEO_WALKTHROUGH: "Video walkthrough",
	VISUAL_MOCKUP: "Visual mockup"
};
var SITE_DEFAULTS = {
	identity: {
		title: "HAMXELL",
		description: "HAMXELL is a living showcase of software, tools and experiments.",
		contactEmail: null,
		footerText: "",
		socialLinks: [],
		footerLinks: [
			{
				label: "Privacy",
				href: "/privacy"
			},
			{
				label: "Terms",
				href: "/terms"
			},
			{
				label: "Journal RSS",
				href: "/journal/rss.xml"
			}
		]
	},
	navigation: { links: [
		["/projects", "Projects"],
		["/lab", "Lab"],
		["/capabilities", "Capabilities"],
		["/journal", "Journal"],
		["/changelog", "Changelog"],
		["/about", "About"],
		["/contact", "Contact"]
	].map(([href, label]) => ({
		href,
		label
	})) },
	home: {
		heroEyebrow: "HAMXELL",
		heroTitle: "Not just a portfolio.",
		heroBody: "A living showcase of software, tools and experiments, each shown with its honest status.",
		heroImageMediaId: null,
		heroImageAlt: "HAMXELL featured visual",
		primaryActionLabel: "Explore projects",
		primaryActionHref: "/projects",
		secondaryActionLabel: "Visit the lab",
		secondaryActionHref: "/lab",
		sections: [
			"flagship",
			"capabilities",
			"lab",
			"contact"
		].map((id) => ({
			id,
			visible: true
		}))
	},
	motion: { level: "FULL" },
	maintenance: {
		enabled: false,
		message: ""
	},
	seo: {
		titleSuffix: "",
		defaultDescription: "",
		defaultOgImageMediaId: null,
		faviconMediaId: null
	}
};
async function loadSite(request, previewToken = null) {
	const { status, body } = await api(previewToken ? `/api/v1/preview/site?token=${encodeURIComponent(previewToken)}` : "/api/v1/site", request);
	if (previewToken && (status !== 200 || !body?.data)) throw new Error("This website preview has expired or is not authorized.");
	return status === 200 && body?.data ? {
		...SITE_DEFAULTS,
		...body.data
	} : SITE_DEFAULTS;
}
var srcset = (url) => url && /^\/media\/[0-9a-f-]{36}$/.test(url) ? [
	480,
	960,
	1600
].map((w) => `${url}?w=${w} ${w}w`).join(", ") : void 0;
var proseBlocks = (text = "") => {
	const out = [];
	const re = /```([\w+#.-]*)\n([\s\S]*?)```/g;
	let last = 0;
	let m;
	const paras = (t) => t.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).forEach((x) => out.push({
		type: "p",
		text: x
	}));
	while (m = re.exec(text)) {
		paras(text.slice(last, m.index));
		out.push({
			type: "code",
			lang: m[1],
			text: m[2].replace(/\n$/, "")
		});
		last = re.lastIndex;
	}
	paras(text.slice(last));
	return out;
};
var formatDate = (iso) => new Date(iso).toLocaleDateString("en-GB", {
	year: "numeric",
	month: "short",
	day: "numeric",
	timeZone: "UTC"
});
async function recentUpdates(request, n = 3) {
	return ((await api("/api/v1/changelog?limit=10", request)).body?.data?.items ?? []).slice(0, n);
}
// src/layouts/Base.astro
createAstro("https://astro.build");
var $$Base = createComponent(async ($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$Base;
	const previewToken = Astro.url.searchParams.get("preview");
	let site;
	try {
		site = await loadSite(Astro.request, previewToken);
	} catch {
		Astro.response.status = 404;
		site = await loadSite(Astro.request);
	}
	const { title: pageTitle = site.identity.title, description = site.seo?.defaultDescription || site.identity.description, noindex: requestedNoindex = false, track: requestedTrack = true, gateView = false, intro = false, ogImage = null, ogType = "website", canonical = null, ogUrl = null } = Astro.props;
	const noindex = requestedNoindex || !!previewToken;
	const track = requestedTrack && !previewToken;
	const suffix = site.seo?.titleSuffix;
	const title = suffix ? pageTitle.replace(/— HAMXELL$/, () => suffix) : pageTitle;
	const path = Astro.url.pathname;
	const nav = site.navigation.links;
	const motion = site.motion.level;
	const origin = Astro.url.origin;
	const defaultOgImage = site.seo?.defaultOgImageMediaId ? `/media/${site.seo.defaultOgImageMediaId}` : null;
	const image = ogImage ? new URL(ogImage, origin).toString() : defaultOgImage ? new URL(defaultOgImage, origin).toString() : null;
	const social = site.identity.socialLinks ?? [];
	const footerLinks = site.identity.footerLinks ?? [
		{
			label: "Privacy",
			href: "/privacy"
		},
		{
			label: "Terms",
			href: "/terms"
		},
		{
			label: "Journal RSS",
			href: "/journal/rss.xml"
		}
	];
	return renderTemplate`<html lang="en"${addAttribute(motion, "data-motion")}><head><meta charset="utf-8"><script src="/theme-init.js"><\/script><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${title}</title><meta name="description"${addAttribute(description, "content")}>${canonical && renderTemplate`<link rel="canonical"${addAttribute(canonical, "href")}>`}${noindex && renderTemplate`<meta name="robots" content="noindex, nofollow">`}<link rel="alternate" type="application/rss+xml" title="HAMXELL Journal" href="/journal/rss.xml"><link rel="alternate" type="application/rss+xml" title="HAMXELL Changelog" href="/changelog/rss.xml"><link rel="alternate" type="application/feed+json" title="HAMXELL Journal (JSON Feed)" href="/journal/feed.json"><link rel="alternate" type="application/feed+json" title="HAMXELL Changelog (JSON Feed)" href="/changelog/feed.json"><meta property="og:site_name"${addAttribute(site.identity.title, "content")}><meta property="og:type"${addAttribute(ogType, "content")}><meta property="og:title"${addAttribute(title, "content")}><meta property="og:description"${addAttribute(description, "content")}>${!noindex && renderTemplate`<meta property="og:url"${addAttribute(ogUrl ?? canonical ?? new URL(path, origin).toString(), "content")}>`}${image && renderTemplate`<meta property="og:image"${addAttribute(image, "content")}>`}<meta name="twitter:card"${addAttribute(image ? "summary_large_image" : "summary", "content")}><meta name="theme-color"${addAttribute(site.theme === "light" ? "#F4F1E8" : "#101513", "content")}><link rel="icon"${addAttribute(site.seo?.faviconMediaId ? `/media/${site.seo.faviconMediaId}` : "/favicon.svg", "href")}><link rel="stylesheet"${addAttribute(previewToken ? `/theme.css?preview=${encodeURIComponent(previewToken)}` : "/theme.css", "href")}>${renderHead($$result)}</head><body${addAttribute(track ? "1" : "0", "data-track")}${addAttribute(gateView ? "1" : "0", "data-gate-view")}>${previewToken && site.maintenance.enabled ? renderTemplate`<main class="wrap"><section class="panel preview-maintenance"><p class="eyebrow muted">HAMXELL · PRIVATE PREVIEW</p><h1>Maintenance mode</h1><p>${site.maintenance.message}</p><p class="muted">This is how visitors will see the site if these settings are published. Nothing has been published.</p></section></main>` : renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`${intro && renderTemplate`<div class="intro" id="intro" data-tone="light" aria-hidden="true" hidden><canvas class="intro-canvas"></canvas><div class="intro-stage">${renderComponent($$result, "Emblem", $$Emblem, {
		"class": "intro-emblem",
		"size": 300
	})}${renderComponent($$result, "Lockup", $$Lockup, {
		"class": "intro-lockup",
		"tagline": true
	})}</div></div>`}<a class="skip" href="#main">Skip to content</a><div id="alert-bar" class="alert-bar" role="alert" hidden></div><div id="banner-stack" class="banner-stack" hidden></div><header class="wrap site-header" id="site-header"><a class="brand" href="/" aria-label="HAMXELL home">${renderComponent($$result, "Lockup", $$Lockup, {})}</a><nav aria-label="Primary" id="site-nav" class="site-nav">${nav.map((l) => renderTemplate`<a class="nav-link"${addAttribute(l.href, "href")}${addAttribute(path === l.href || l.href !== "/" && path.startsWith(l.href + "/") ? "page" : void 0, "aria-current")}>${l.label}</a>`)}<a class="nav-link nav-restricted" href="/restricted">Restricted collection</a></nav><div class="header-tools"><button class="btn" type="button" id="mode-toggle" hidden${addAttribute(site.theme === "light" ? "dark" : "light", "data-next")}><svg class="sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19"></path></svg><svg class="moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M21 13A9 9 0 1111 3a7 7 0 0010 10z"></path></svg><span class="mode-text"></span></button><button class="btn" type="button" id="open-palette" aria-label="Search and commands" title="Search (Ctrl/⌘ K)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg></button><button class="btn" type="button" id="open-notices" aria-label="Notifications" title="Notifications"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8M10 21a2 2 0 004 0"></path></svg><span class="count-pill" id="notice-count" hidden>0</span></button><button class="btn" type="button" id="open-stars" aria-label="Starred projects" title="Starred projects"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7z"></path></svg><span class="count-pill" id="star-count" hidden>0</span></button><a class="btn" href="/restricted" id="restricted-link" aria-label="Restricted collection" title="Restricted collection"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 118 0v4"></path></svg></a><button class="btn nav-toggle" type="button" id="nav-toggle" aria-expanded="false" aria-controls="site-nav" aria-label="Menu"><span class="bars" aria-hidden="true"></span></button></div></header><main id="main" tabindex="-1" class="wrap"${addAttribute(path, "data-route")}>${renderComponent($$result, "PageIntro", $$PageIntro, { "path": path })}${renderSlot($$result, $$slots["default"])}</main><footer class="wrap site-footer">${renderComponent($$result, "Lockup", $$Lockup, {
		"class": "footer-lockup",
		"tagline": true
	})}<p>${site.identity.footerText || "HAMXELL. Projects are shown with their real status; prototypes are not presented as finished products."} ${footerLinks.map((l, i) => renderTemplate`${renderComponent($$result, "Fragment", Fragment, {}, { "default": ($$result) => renderTemplate`${i > 0 && " · "}<a${addAttribute(l.href, "href")}>${l.label}</a>` })}`)}</p><nav class="footer-nav" aria-label="Footer">${nav.map((l) => renderTemplate`<a${addAttribute(l.href, "href")}>${l.label}</a>`)}</nav>${social.length > 0 && renderTemplate`<ul class="social" aria-label="Social links">${social.map((s) => renderTemplate`<li><a${addAttribute(s.url, "href")} rel="me noopener noreferrer" target="_blank">${s.label}</a></li>`)}</ul>`}<p class="status-line"><span class="dot" id="status-dot" aria-hidden="true"></span><span id="status-text" role="status">Checking status…</span></p><svg class="footer-giant" viewBox="0 0 1000 190" aria-hidden="true"><text x="0" y="175" font-size="230" font-weight="800" textLength="1000" lengthAdjust="spacingAndGlyphs">HAMXELL</text></svg></footer><button type="button" class="to-top" id="to-top" aria-label="Back to top" hidden>↑</button><aside class="announce" id="announce" aria-label="Featured" hidden></aside><dialog class="drawer" id="stars-drawer" aria-labelledby="stars-title"><h2 id="stars-title">Starred projects</h2><p class="muted">Saved in this browser only. No account needed.</p><ul id="stars-list" class="grid"></ul><p id="stars-empty" class="muted">Nothing starred yet.</p><button class="btn" type="button" id="stars-compare-go" hidden>⇄ Compare</button><div id="stars-compare" class="compare" hidden></div><div class="cluster"><button class="btn" id="stars-clear" type="button">Clear all</button><button class="btn" id="stars-close" type="button">Close</button></div></dialog><dialog class="drawer" id="notices-drawer" aria-labelledby="notices-title"><div class="notice-head"><h2 id="notices-title">Notifications</h2><div class="cluster"><button class="btn" id="notices-clear" type="button" hidden>Clear all</button><button class="btn" id="notices-close" type="button">Close</button></div></div><ul id="notices-list" class="stack"></ul><p id="notices-empty" class="muted">No notifications.</p></dialog><dialog class="palette" id="palette" aria-label="Search and commands"><input id="palette-input" type="search" placeholder="Search projects, pages…" aria-label="Search" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="palette-list"><ul id="palette-list" role="listbox" class="palette-list"></ul></dialog><dialog class="lightbox" id="lightbox" aria-label="Image viewer"><button class="btn lb-close" type="button" id="lb-close" aria-label="Close">✕</button><button class="btn lb-prev" type="button" id="lb-prev" aria-label="Previous image">‹</button><figure class="lb-stage"><img id="lb-img" alt=""><figcaption id="lb-cap"></figcaption></figure><button class="btn lb-next" type="button" id="lb-next" aria-label="Next image">›</button></dialog>${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=0&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=1&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=2&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=3&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=4&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=5&lang.ts")}${renderScript($$result, "/src/layouts/Base.astro?astro&type=script&index=6&lang.ts")}` })}`}</body></html>`;
}, "/src/layouts/Base.astro", void 0);
export { api as a, loadSite as c, safeNext as d, srcset as f, createComponent as h, TYPE_LABEL as i, proseBlocks as l, renderScript as m, DEMO_LABEL as n, formatDate as o, $$Emblem as p, STATUS as r, gateUrl as s, $$Base as t, recentUpdates as u };
