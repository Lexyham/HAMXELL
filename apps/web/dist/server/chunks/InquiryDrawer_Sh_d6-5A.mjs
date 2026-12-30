import { f as renderTemplate, p as maybeRenderHead, r as renderComponent, v as addAttribute } from "./server_CpDQB-jQ.mjs";
import { t as createAstro } from "./compiler_BzTQfCKO.mjs";
import { h as createComponent, p as $$Emblem } from "./Base_DEGP0geg.mjs";
// src/components/InquiryDrawer.astro
createAstro("https://astro.build");
var $$InquiryDrawer = createComponent(($$result, $$props, $$slots) => {
	const Astro = $$result.createAstro($$props, $$slots);
	Astro.self = $$InquiryDrawer;
	const { projectId = "", projectName = "" } = Astro.props;
	const attachOn = process.env.INQUIRY_ATTACHMENTS !== "false";
	const maxFiles = Number(process.env.INQUIRY_ATTACHMENT_MAX_FILES) || 3;
	const maxBytes = Number(process.env.INQUIRY_ATTACHMENT_MAX_BYTES) || 5242880;
	const siteKey = process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY ? process.env.TURNSTILE_SITE_KEY : "";
	return renderTemplate`${maybeRenderHead($$result)}<dialog class="drawer" id="inquiry-drawer" aria-labelledby="inq-title"${addAttribute(projectId, "data-project-id")}><form id="inquiry-form" novalidate><h2 id="inq-title">${projectName ? `Ask about ${projectName}` : "Send an inquiry"}</h2><label class="field">Name<input name="name" required maxlength="120" autocomplete="name"><span class="err" data-err="name"></span></label><label class="field">Email<input name="email" type="email" required maxlength="254" autocomplete="email"><span class="err" data-err="email"></span></label><label class="field">What do you need?<textarea name="message" rows="5" required minlength="10" maxlength="5000"></textarea><span class="err" data-err="message"></span></label><label class="field">Project requirements <span class="muted">(optional: scope, timeline, must-haves)</span><textarea name="requirements" rows="3" maxlength="3000"></textarea><span class="err" data-err="requirements"></span></label>${attachOn && renderTemplate`<label class="field">Attachments <span class="muted">(optional · up to ${maxFiles} files, ${Math.round(maxBytes / 1048576)} MB each · PNG, JPEG, WebP, PDF, TXT, MD, CSV)</span><input name="attachments" type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf,.txt,.md,.csv"${addAttribute(maxFiles, "data-max-files")}${addAttribute(maxBytes, "data-max-bytes")}><span class="err" data-err="attachments"></span></label>`}<div class="hp" aria-hidden="true"><label>Leave empty<input name="website" tabindex="-1" autocomplete="off"></label></div>${siteKey && renderTemplate`<div id="inq-turnstile"${addAttribute(siteKey, "data-sitekey")}></div>`}<fieldset class="attach" id="inq-starred" hidden></fieldset><p class="status-msg" role="status" aria-live="polite" id="inq-status"></p><div class="cluster"><button class="btn btn-primary" type="submit" id="inq-submit"><span>Send</span>${renderComponent($$result, "Emblem", $$Emblem, {
		"class": "emblem-loader",
		"size": 18
	})}</button><button class="btn" type="button" id="inq-close">Close</button></div></form></dialog>`;
}, "/src/components/InquiryDrawer.astro", void 0);
export { $$InquiryDrawer as t };
