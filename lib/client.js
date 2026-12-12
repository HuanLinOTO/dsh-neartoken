window.__ModuleLoader__.load({
	id: "dsh-neartoken",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let dsh_unified_model = require("dsh-unified-model");
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		//#region src/protocol.ts
		/**
		* The wire vocabulary shared by the Host routes and the browser section: the
		* route paths and the JSON each answers. Both build faces import this file, so
		* a route rename cannot leave the browser calling a path the Host stopped
		* serving.
		*
		* Nothing here carries a password: the plugin never collects site credentials.
		* A connection is authorized by the site's own device-authorization flow, in
		* the user's browser — the Host only polls its result.
		*
		* @module
		*/
		/** State read by the settings page before it draws, and while it waits. */
		const STATUS_PATH = "/neartoken/status";
		/**
		* Re-read the wallet right now, then answer with the same state `STATUS_PATH`
		* reads. The Host already refreshes on its own cadence; this is the page asking
		* for that read early, and the answer carries the fresh numbers.
		*/
		const REFRESH_PATH = "/neartoken/refresh";
		/** Start a device authorization (the Host then polls the site). */
		const AUTHORIZE_PATH = "/neartoken/authorize";
		/** Abandon the authorization in progress. */
		const CANCEL_PATH = "/neartoken/cancel";
		/**
		* Ask the Host to open the pending confirmation page in the user's own browser.
		* The request carries no address: the Host opens the one it is waiting on.
		*/
		const OPEN_PATH = "/neartoken/open";
		/** Forget the stored key and revoke it on the site. */
		const LOGOUT_PATH = "/neartoken/logout";
		/** Read the catalog beside the stored whitelist; POST a new whitelist. */
		const MODELS_PATH = "/neartoken/models";
		/** Read the picture models and the image-generation setting; POST one change to it. */
		const IMAGES_PATH = "/neartoken/images";
		/** Read the long-connection switch; POST its new state. */
		const LINK_PATH = "/neartoken/link";
		/** Read the anti-degradation switch; POST its new state. */
		const GUARD_PATH = "/neartoken/guard";
		/** Read one conversation's group preference; POST a new one. */
		const GROUP_PATH = "/neartoken/group";
		/** Read one conversation's service tier; POST a new one. */
		const SERVICE_TIER_PATH = "/neartoken/service-tier";
		/** The masking switch, its rule buckets, and what this conversation sent masked. */
		const PRIVACY_PATH = "/neartoken/privacy";
		/** Read the site's top-up offer; POST one order and open its checkout page. */
		const TOPUP_PATH = "/neartoken/topup";
		/**
		* Check one top-up amount before it is sent.
		* @param amount - the number the user typed or picked.
		* @param min - the site's floor, in its display currency.
		* @returns the refusal to show, or undefined when the amount is acceptable.
		*/
		function computeAmountError(amount, min) {
			if (!Number.isInteger(amount) || amount <= 0) return "充值金额必须是整数";
			if (amount < min) return `充值金额不能低于 ${min}`;
		}
		/** Model family the anti-degradation switch serves: the fourth Gemini generation onward. */
		const GEMINI_4_PREFIX = "gemini-4";
		/** A vendor prefix in front of the family, as some routes publish it. */
		const VENDOR_PREFIX = /^(?:[a-z0-9-]+\/)+/;
		/**
		* Whether one model belongs to the family the anti-degradation switch serves.
		*
		* Both halves ask this: the model seat decides whether to offer the switch, and
		* the Host decides whether the request body is rewritten. A bare model id and a
		* catalog id (`"<group>::<model>"`) are both accepted, because only the ones
		* closest to the model mean anything.
		* @param model - a bare model id, or a catalog id carrying a `group::` prefix.
		* @returns true for the Gemini-4 generation and later.
		*/
		function isGemini4(model) {
			const at = model.lastIndexOf("::");
			return (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase().replace(VENDOR_PREFIX, "").startsWith(GEMINI_4_PREFIX);
		}
		/** Model family whose requests carry a service tier: OpenAI's GPT line. */
		const GPT_FAMILY = "gpt";
		/**
		* Whether one model is a GPT the site prices a service tier for.
		*
		* Both halves ask this: the model seat decides whether to offer the level, and
		* the Host decides whether a request body carries it. A bare model id and a
		* catalog id (`"<group>::<model>"`) are both accepted.
		* @param model - a bare model id, or a catalog id carrying a `group::` prefix.
		* @returns true for the GPT family.
		*/
		function isGptModel(model) {
			const at = model.lastIndexOf("::");
			return (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase().replace(VENDOR_PREFIX, "").includes(GPT_FAMILY);
		}
		/**
		* The service tiers a GPT request may ask the site for.
		*
		* `default` sends no field at all: the site's own routing decides, which is
		* what every request did before this level existed.
		*/
		const SERVICE_TIERS = [
			"default",
			"fast",
			"ultrafast"
		];
		/** How far back the usage overview looks. */
		const USAGE_RANGES = [
			"day",
			"week",
			"month"
		];
		/**
		* The usage-overview path: `GET ?range=day|week|month` answers a window.
		*
		* A site that predates the endpoint, or one that cannot be reached, answers
		* `available: false` with the reason — the page then says so in one line
		* instead of drawing an empty chart that would read as "no usage".
		*/
		const USAGE_PATH = "/neartoken/usage";
		//#endregion
		//#region src/privacy/rules.ts
		/**
		* The shape one placeholder takes, as a fresh global matcher.
		*
		* A placeholder is `{{KIND_xxxxxxxx}}`: the kind in upper case, then eight lower
		* case letters and digits derived from the value itself, so one value always
		* comes back as the same placeholder.
		* @returns a matcher over placeholder text.
		*/
		function placeholderPattern() {
			return /\{\{[A-Z][A-Z0-9_]*_[a-z0-9]{8}\}\}/gu;
		}
		/**
		* Whether a run of digits passes the Luhn check a card number satisfies.
		* @param value - the digits, with any spaces or dashes still in them.
		* @returns true when the digits check out as a card number.
		*/
		function luhn(value) {
			const digits = value.replace(/[^0-9]/gu, "");
			if (digits.length < 13 || digits.length > 19) return false;
			let sum = 0;
			let double = false;
			for (let index = digits.length - 1; index >= 0; index -= 1) {
				let digit = Number(digits[index]);
				if (double) {
					digit *= 2;
					if (digit > 9) digit -= 9;
				}
				sum += digit;
				double = !double;
			}
			return sum % 10 === 0;
		}
		/** The rule table. Secrets first, then personal data, then the home directory. */
		const RULES = [
			{
				kind: "PRIVATE_KEY",
				bucket: "secrets",
				expression: () => /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bsk-[A-Za-z0-9_-]{16,}/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bgh[pousr]_[A-Za-z0-9]{30,}/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bgithub_pat_[A-Za-z0-9_]{20,}/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bAKIA[0-9A-Z]{16}\b/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bxox[abposr]-[A-Za-z0-9-]{10,}/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bAIza[0-9A-Za-z_-]{35}\b/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/dg
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\b[A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|password|passwd|credential)[A-Za-z0-9_]*\s*[:=]\s*["']?([^\s"',;]{8,})/dgi,
				group: 1
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s/@]+)@/dgi,
				group: 1
			},
			{
				kind: "API_KEY",
				bucket: "secrets",
				expression: () => /\bBearer\s+([A-Za-z0-9._-]{20,})/dg,
				group: 1
			},
			{
				kind: "EMAIL",
				bucket: "personal",
				expression: () => /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/dg
			},
			{
				kind: "PHONE",
				bucket: "personal",
				expression: () => /(?<!\d)1[3-9]\d{9}(?!\d)/dg
			},
			{
				kind: "PHONE",
				bucket: "personal",
				expression: () => /(?<!\d)\+\d{11,15}(?!\d)/dg
			},
			{
				kind: "CARD",
				bucket: "personal",
				expression: () => /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/dg,
				accept: luhn
			},
			{
				kind: "IP",
				bucket: "personal",
				expression: () => /(?<![\d.])(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}(?!\d)/dg
			},
			{
				kind: "IP",
				bucket: "personal",
				expression: () => /(?<![\d.])192\.168\.\d{1,3}\.\d{1,3}(?!\d)/dg
			},
			{
				kind: "IP",
				bucket: "personal",
				expression: () => /(?<![\d.])172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}(?!\d)/dg
			},
			{
				kind: "PATH",
				bucket: "paths",
				expression: () => /[A-Za-z]:\\+[Uu]sers\\+([^\\\s"'<>|]+)/dg,
				group: 1
			},
			{
				kind: "PATH",
				bucket: "paths",
				expression: () => /\/(?:home|Users)\/([^/\s"'<>|]+)/dg,
				group: 1
			}
		];
		/**
		* Ranges a rule never looks inside: already-encoded bytes, an existing
		* placeholder, and an identifier another program matches by every character.
		* @param text - the original text.
		* @returns the ranges to leave alone.
		*/
		function skippedSpans(text) {
			const ranges = [];
			const collect = (expression) => {
				for (const match of text.matchAll(expression)) {
					if (match[0].length === 0) continue;
					const start = match.index ?? 0;
					ranges.push({
						start,
						end: start + match[0].length
					});
				}
			};
			collect(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/giu);
			collect(placeholderPattern());
			collect(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu);
			collect(/\b[0-9a-f]{32,}\b/giu);
			return ranges;
		}
		/**
		* Whether a bucket is switched on.
		* @param bucket - the rule's bucket.
		* @param options - what the user chose.
		* @returns true when its rules run.
		*/
		function bucketOn(bucket, options) {
			switch (bucket) {
				case "secrets": return options.secrets;
				case "personal": return options.personal;
				case "paths": return options.paths;
			}
		}
		/**
		* Find every span of a text a placeholder should stand in for.
		*
		* Secrets win over personal data and both over the home directory: the first
		* rule to claim a stretch of text keeps it, so an email inside a password
		* assignment is masked once, as the secret it is.
		* @param text - the text to scan.
		* @param options - which rules run and which values stay.
		* @returns the spans, in ascending order and never overlapping.
		*/
		function findSpans(text, options) {
			if (text === "") return [];
			const skipped = skippedSpans(text);
			const accepted = [];
			const blocked = (start, end) => skipped.some((range) => start < range.end && end > range.start) || accepted.some((span) => start < span.end && end > span.start);
			const allow = options.allow.map((value) => value.trim().toLowerCase()).filter((value) => value !== "");
			const take = (start, end, kind) => {
				if (end <= start || blocked(start, end)) return;
				if (allow.includes(text.slice(start, end).toLowerCase())) return;
				accepted.push({
					start,
					end,
					kind
				});
			};
			for (const rule of RULES) {
				if (!bucketOn(rule.bucket, options)) continue;
				for (const match of text.matchAll(rule.expression())) {
					const range = match.indices?.[rule.group ?? 0];
					if (range === void 0) continue;
					const [start, end] = range;
					if (rule.accept !== void 0 && !rule.accept(text.slice(start, end))) continue;
					take(start, end, rule.kind);
				}
			}
			for (const word of options.words) {
				const needle = word.trim();
				if (needle.length < 2) continue;
				let at = text.indexOf(needle);
				while (at >= 0) {
					take(at, at + needle.length, "WORD");
					at = text.indexOf(needle, at + needle.length);
				}
			}
			return accepted.sort((left, right) => left.start - right.start);
		}
		//#endregion
		//#region src/client/privacy.ts
		/** The character one masked position is drawn with. */
		const MARK = "•";
		/** Fewest and most marks one span is drawn with, whatever its length. */
		const MIN_MARKS = 3;
		const MAX_MARKS = 32;
		/** The label one masked span is drawn with, by the kind the rule found. */
		const KIND_LABEL = {
			PRIVATE_KEY: "privacy.kind.PRIVATE_KEY",
			API_KEY: "privacy.kind.API_KEY",
			EMAIL: "privacy.kind.EMAIL",
			PHONE: "privacy.kind.PHONE",
			CARD: "privacy.kind.CARD",
			IP: "privacy.kind.IP",
			PATH: "privacy.kind.PATH",
			WORD: "privacy.kind.WORD"
		};
		/** Nothing is masked: the shape the rules take while the switch is off. */
		const PRIVACY_OFF = {
			secrets: false,
			personal: false,
			paths: false,
			words: [],
			allow: []
		};
		/**
		* What the marks are drawn with, in force before anything has been read.
		*
		* It starts on rather than off, because a rule that answered "nothing to hide"
		* while the first read was still in flight would keep that answer in the text
		* registry's cache. The Host's own answer replaces these values in place.
		*/
		const MARK_OPTIONS = {
			secrets: true,
			personal: true,
			paths: true,
			words: [],
			allow: []
		};
		/**
		* Adopt one settings answer for the marks.
		* @param state - the state the Host answered; nothing is adopted when there was none.
		*/
		function adoptPrivacyState(state) {
			if (state === void 0) return;
			const next = privacyOptionsOf(state);
			MARK_OPTIONS.secrets = next.secrets;
			MARK_OPTIONS.personal = next.personal;
			MARK_OPTIONS.paths = next.paths;
			MARK_OPTIONS.words = [...next.words];
			MARK_OPTIONS.allow = [...next.allow];
		}
		/** Credential families whose opening characters identify the value without giving it away. */
		const IDENTIFYING_PREFIX = /^(?:sk-|rk-|gh[pousr]_|github_pat_|AKIA|xox[abposr]-|AIza|eyJ)/;
		/**
		* How much of a masked value stays readable.
		*
		* A credential is recognized by its first characters and the reader wants to know
		* which key this is; an address, a phone number or a path is recognized by what
		* follows, so none of it is shown.
		* @param kind - what the span is.
		* @param value - the original text.
		* @returns the opening characters to keep, or an empty string.
		*/
		function prefixOf(kind, value) {
			if (kind !== "API_KEY") return "";
			if (!IDENTIFYING_PREFIX.test(value)) return "";
			return value.slice(0, 8);
		}
		/**
		* The marks that stand in for one span.
		* @param span - the span being masked.
		* @returns one mark per character, within bounds.
		*/
		function marksOf(span) {
			return MARK.repeat(Math.min(Math.max(span.end - span.start, MIN_MARKS), MAX_MARKS));
		}
		/**
		* The rule options one settings read describes.
		* @param state - the last state the Host answered, when there was one.
		* @returns the options the rules and the badge read.
		*/
		function privacyOptionsOf(state) {
			if (state === void 0 || !state.enabled) return PRIVACY_OFF;
			return {
				secrets: state.secrets,
				personal: state.personal,
				paths: state.paths,
				words: state.words,
				allow: state.allow
			};
		}
		/**
		* The matcher that draws the reader's own private spans masked.
		*
		* It runs after the shipped credential rule (order 0), so a credential keeps the
		* mask that names it as one; this rule covers what that rule does not — paths,
		* private addresses, and the reader's own words.
		* @param options - the masking options in force, read per query so a save applies at once.
		* @returns the `redacted` rule.
		*/
		function createRedactedRule(options) {
			let scannedText = "";
			let scannedSpans = [];
			return {
				id: "redacted",
				order: -10,
				match(text, from) {
					if (text !== scannedText) {
						scannedText = text;
						scannedSpans = findSpans(text, options());
					}
					const span = scannedSpans.find((entry) => entry.start >= from);
					if (span === void 0) return void 0;
					return {
						id: "redacted",
						start: span.start,
						end: span.end,
						data: {
							kind: span.kind,
							masked: marksOf(span)
						}
					};
				}
			};
		}
		//#endregion
		//#region src/client/api.ts
		/**
		* The browser half of the settings-page carrier: same-origin calls to the Host
		* routes declared in ../protocol.ts.
		*
		* @module
		*/
		/**
		* A top-up call the Host refused, carrying its stable code so the page can tell
		* "this key is not a device key, reconnect" from "the site said no".
		*/
		var NearTokenTopupRefusal = class extends Error {
			/** The Host's stable refusal code, such as not-dsh. */
			code;
			/**
			* @param code - the Host's refusal code.
			* @param message - the wording to show.
			*/
			constructor(code, message) {
				super(message);
				this.name = "NearTokenTopupRefusal";
				this.code = code;
			}
		};
		/**
		* Read one JSON answer, turning an HTTP refusal into a thrown error.
		* @param response - the pending response.
		* @returns the parsed body.
		* @throws {Error} when the route answered a non-2xx status.
		*/
		async function jsonOf(response) {
			if (!response.ok) throw await failureOf(response);
			return await response.json();
		}
		/**
		* Read the reason a route refused, so the page can show it.
		*
		* The Host publishes a failure's whole text in `message` — its stack and cause
		* chain included; the body's own `error` member covers a site-answered refusal.
		* A refusal carrying neither (an empty answer from the Host's fence) leaves the
		* status code as the only fact there is.
		* @param response - the refused response.
		* @returns the error to throw.
		*/
		async function failureOf(response) {
			const body = await response.json().catch(() => void 0);
			for (const candidate of [body?.message, body?.error]) if (typeof candidate === "string" && candidate !== "") return new Error(candidate);
			return /* @__PURE__ */ new Error(`HTTP ${String(response.status)}`);
		}
		/**
		* Read one top-up answer, turning a coded refusal into {@link NearTokenTopupRefusal}.
		* @param response - the pending response.
		* @returns the parsed body.
		* @throws {NearTokenTopupRefusal} when the Host refused with a code.
		*/
		async function refusalAware(response) {
			if (response.ok) return await response.json();
			const refusal = await response.json().catch(() => ({
				code: "refused",
				message: `HTTP ${String(response.status)}`
			}));
			throw new NearTokenTopupRefusal(refusal.code ?? "refused", refusal.message ?? `HTTP ${String(response.status)}`);
		}
		/**
		* Build the carrier.
		* @param fetcher - HTTP carrier; defaults to the page's own fetch.
		* @returns the section's four calls.
		*/
		function createNearTokenApi(fetcher = (input, init) => fetch(input, init)) {
			/** POST one empty JSON body and read its JSON answer. */
			const post = async (path) => jsonOf(await fetcher(path, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}"
			}));
			return {
				async status() {
					return await jsonOf(await fetcher(STATUS_PATH, { headers: { accept: "application/json" } }));
				},
				async refreshAccount() {
					return await post(REFRESH_PATH);
				},
				async usage(range) {
					return await jsonOf(await fetcher(`${USAGE_PATH}?range=${range}`, { headers: { accept: "application/json" } }));
				},
				async begin(affCode) {
					return await jsonOf(await fetcher(AUTHORIZE_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ affCode })
					}));
				},
				async cancel() {
					await post(CANCEL_PATH);
				},
				async openBrowser() {
					const response = await fetcher(OPEN_PATH, { method: "POST" });
					if (!response.ok) throw await failureOf(response);
				},
				async signOut() {
					await post(LOGOUT_PATH);
				},
				async models() {
					return await jsonOf(await fetcher(MODELS_PATH, { headers: { accept: "application/json" } }));
				},
				async saveModels(enabled, meta) {
					await jsonOf(await fetcher(MODELS_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({
							enabled,
							...meta === void 0 ? {} : { meta }
						})
					}));
				},
				async topupInfo() {
					return await refusalAware(await fetcher(TOPUP_PATH, { headers: { accept: "application/json" } }));
				},
				async startTopup(amount, paymentMethod) {
					await refusalAware(await fetcher(TOPUP_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({
							amount,
							paymentMethod
						})
					}));
				},
				async images() {
					return await jsonOf(await fetcher(IMAGES_PATH, { headers: { accept: "application/json" } }));
				},
				async saveImages(patch) {
					const response = await fetcher(IMAGES_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					});
					if (!response.ok) throw await failureOf(response);
				},
				async link() {
					return await jsonOf(await fetcher(LINK_PATH, { headers: { accept: "application/json" } }));
				},
				async saveLink(patch) {
					const response = await fetcher(LINK_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					});
					if (!response.ok) throw await failureOf(response);
				},
				async group(sessionId, model) {
					const query = `?session=${encodeURIComponent(sessionId)}&model=${encodeURIComponent(model)}`;
					return await jsonOf(await fetcher(`${GROUP_PATH}${query}`, { headers: { accept: "application/json" } }));
				},
				async saveGroup(patch) {
					const response = await fetcher(GROUP_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					});
					if (!response.ok) throw await failureOf(response);
				},
				async serviceTier(sessionId, model) {
					const query = `?session=${encodeURIComponent(sessionId)}&model=${encodeURIComponent(model)}`;
					return await jsonOf(await fetcher(`${SERVICE_TIER_PATH}${query}`, { headers: { accept: "application/json" } }));
				},
				async saveServiceTier(patch) {
					const response = await fetcher(SERVICE_TIER_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					});
					if (!response.ok) throw await failureOf(response);
				},
				async guard() {
					return await jsonOf(await fetcher(GUARD_PATH, { headers: { accept: "application/json" } }));
				},
				async saveGuard(enabled) {
					const response = await fetcher(GUARD_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ enabled })
					});
					if (!response.ok) throw await failureOf(response);
				},
				async privacy(sessionId) {
					const query = sessionId === void 0 ? "" : `?session=${encodeURIComponent(sessionId)}`;
					const state = await jsonOf(await fetcher(`${PRIVACY_PATH}${query}`, { headers: { accept: "application/json" } }));
					adoptPrivacyState(state);
					return state;
				},
				async savePrivacy(patch) {
					const response = await fetcher(PRIVACY_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					});
					if (!response.ok) throw await failureOf(response);
				}
			};
		}
		//#endregion
		//#region \0dsh-css:src/client/privacy.module.css.mjs
		const css$2 = ".ZcGcgW_badge{height:24px;font-family:var(--dsw-font-mono,ui-monospace, SFMono-Regular, Menlo, monospace);vertical-align:middle;cursor:pointer;user-select:none;color:var(--dsw-alias-label-secondary,#475569);background:var(--dsw-alias-button-elevated-fill,#ffffffdb);border:1px solid color-mix(in srgb, currentColor 14%, transparent);border-radius:6px;align-items:center;gap:5px;margin:0 2px;padding:0 6px 0 8px;font-size:12.5px;line-height:1;transition:background .16s cubic-bezier(.2,.8,.2,1),border-color .16s,box-shadow .16s;display:inline-flex;box-shadow:0 1px 1px #0f172a08}.ZcGcgW_badge:hover{border-color:#2563eb59;box-shadow:0 1px 3px #2563eb14}.ZcGcgW_badgeOn{white-space:normal;word-break:break-all;border-color:#d9770666;align-items:flex-start;height:auto;min-height:24px;padding:3px 6px 3px 8px;line-height:1.45;box-shadow:0 0 0 2px #f59e0b1a}.ZcGcgW_kind{letter-spacing:0;opacity:.7;border-right:1px solid color-mix(in srgb, currentColor 18%, transparent);padding-right:5px;font-family:inherit;font-size:11px}.ZcGcgW_prefix{color:var(--dsw-alias-label-primary,#1e293b);letter-spacing:-.01em;font-weight:500}.ZcGcgW_dots{align-items:center;gap:2.5px;padding:0 2px;display:inline-flex}.ZcGcgW_dots i{opacity:.45;background:currentColor;border-radius:50%;width:4px;height:4px;display:block}.ZcGcgW_value{color:var(--dsw-alias-label-primary,#1e293b);font-weight:500}.ZcGcgW_actions{flex-shrink:0;align-items:center;gap:2px;margin-left:2px;display:inline-flex}.ZcGcgW_badgeOn .ZcGcgW_actions{margin-top:2px}.ZcGcgW_iconBtn{width:18px;height:18px;color:var(--dsw-alias-label-tertiary,#64748b);cursor:pointer;background:0 0;border:none;border-radius:4px;justify-content:center;align-items:center;padding:0;transition:background .12s,color .12s;display:inline-flex}.ZcGcgW_iconBtn:hover{background:color-mix(in srgb, currentColor 10%, transparent);color:var(--dsw-alias-label-primary,#0f172a)}";
		const tagId$2 = "dsh-neartoken/privacy.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$2;
			tag.textContent = css$2;
			document.head.appendChild(tag);
		}
		var privacy_module_css_default = {
			"badgeOn": "ZcGcgW_badgeOn",
			"badge": "ZcGcgW_badge",
			"iconBtn": "ZcGcgW_iconBtn",
			"dots": "ZcGcgW_dots",
			"kind": "ZcGcgW_kind",
			"prefix": "ZcGcgW_prefix",
			"value": "ZcGcgW_value",
			"actions": "ZcGcgW_actions"
		};
		//#endregion
		//#region src/client/RedactedText.tsx
		/**
		* One masked span, drawn the way a credential chip is drawn: what kind it is, the
		* characters that identify it, six dots for the rest, and the value one click away.
		*
		* Nothing here changes the message: the marks are painted over the reader's own
		* text, and copy, search and the model's input still see the original characters.
		*
		* @module
		*/
		/** How many dots stand in for a masked value, whatever its length. */
		const DOTS = 6;
		/** How long a copied mark stays acknowledged, in milliseconds. */
		const COPIED_MS = 1200;
		const svgProps = {
			fill: "none",
			stroke: "currentColor",
			strokeWidth: 2,
			strokeLinecap: "round",
			strokeLinejoin: "round",
			"aria-hidden": true
		};
		const EYE_OPEN = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
			width: "13",
			height: "13",
			viewBox: "0 0 24 24",
			...svgProps,
			children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
				cx: "12",
				cy: "12",
				r: "3"
			})]
		});
		const EYE_OFF = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
			width: "13",
			height: "13",
			viewBox: "0 0 24 24",
			...svgProps,
			children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M14.084 14.158a3 3 0 0 1-4.242-4.242" }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "m2 2 20 20" })
			]
		});
		const COPY = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
			width: "12",
			height: "12",
			viewBox: "0 0 24 24",
			...svgProps,
			children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
				width: "14",
				height: "14",
				x: "8",
				y: "8",
				rx: "2",
				ry: "2"
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" })]
		});
		const COPIED = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
			width: "12",
			height: "12",
			viewBox: "0 0 24 24",
			...svgProps,
			children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M20 6 9 17l-5-5" })
		});
		/**
		* Draw one masked span.
		* @param props - the node, its original spelling, the interaction mode, and the locale seat.
		* @returns the pill, with the value once it is revealed.
		*/
		function RedactedText({ node, raw, interactive, t }) {
			const [revealed, setRevealed] = (0, react.useState)();
			const [copied, setCopied] = (0, react.useState)(false);
			const shown = interactive && revealed === raw;
			const kind = node.data.kind;
			const label = t(KIND_LABEL[kind] ?? "privacy.kind.other");
			const prefix = prefixOf(kind, raw);
			const action = t(shown ? "privacy.hide" : "privacy.reveal");
			(0, react.useEffect)(() => {
				if (!copied) return;
				const timer = setTimeout(() => {
					setCopied(false);
				}, COPIED_MS);
				return () => {
					clearTimeout(timer);
				};
			}, [copied]);
			const copy = () => {
				const clipboard = navigator.clipboard;
				if (clipboard === void 0) return;
				clipboard.writeText(raw).then(() => {
					setCopied(true);
				}, () => {});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: shown ? `${privacy_module_css_default.badge} ${privacy_module_css_default.badgeOn}` : privacy_module_css_default.badge,
				"data-kind": kind,
				"data-revealed": shown ? "true" : "false",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: privacy_module_css_default.kind,
						children: label
					}),
					prefix === "" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: privacy_module_css_default.prefix,
						children: prefix
					}),
					shown ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: privacy_module_css_default.value,
						children: raw
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: privacy_module_css_default.dots,
						"aria-label": label,
						children: Array.from({ length: DOTS }, (_, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("i", {}, index))
					}),
					interactive ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: privacy_module_css_default.actions,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: privacy_module_css_default.iconBtn,
							title: action,
							"aria-label": action,
							"aria-pressed": shown,
							onClick: () => {
								setRevealed(shown ? void 0 : raw);
							},
							children: shown ? EYE_OFF : EYE_OPEN
						}), shown ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: privacy_module_css_default.iconBtn,
							title: t("privacy.copy"),
							"aria-label": t("privacy.copy"),
							onClick: copy,
							children: copied ? COPIED : COPY
						}) : null]
					}) : null
				]
			});
		}
		//#endregion
		//#region src/host/route-id.ts
		/**
		* The two parts of a catalog model id.
		*
		* A catalog id is `"<group>::<model>"`, where the group is display text that
		* may itself contain `::` and the separator that matters is the one closest to
		* the model. The request body carries the bare model only, so every place that
		* has to compare a stored id with a sent one decodes first.
		*
		* @module
		*/
		/**
		* Decode one catalog model id into its routing parts.
		* @param id - a catalog id ("`[低价] Grok::grok-4.6`") or a bare model name.
		* @returns the group (when the id carries one) and the real model name.
		*/
		function decodeRoute(id) {
			const at = id.lastIndexOf("::");
			if (at <= 0) return { model: id };
			return {
				group: id.slice(0, at),
				model: id.slice(at + 2)
			};
		}
		//#endregion
		//#region src/client/groups.ts
		/**
		* The group dimension, folded out of catalog names.
		*
		* The NearToken provider (this plugin's own host half) expands the site's
		* `/api/pricing` into one catalog model per (group, model) pair, named
		* `"<model> @ <group>"`. The picker folds those back into one row per model
		* and turns the group into its own selectable level.
		*
		* Group names carry a badge convention on the site: a run of bracketed tags
		* before the group's own name (`[低价][反重力] Claude`). Those render as
		* colored capsules; the ratio comes through the catalog entry's description
		* (`分组倍率 0.4x`).
		*
		* Prototype scope: the provider allowlist and the name separator are
		* hardcoded. They become Config fields once the shape settles.
		*/
		/** Providers whose catalog names carry a group suffix. */
		const GROUPED_PROVIDERS = ["neartoken"];
		/** Tags that carry a tier meaning, with the hue the site gives each of them. */
		const KNOWN_TAG_TONES = {
			满血: "rose",
			低价: "emerald",
			神秘: "violet",
			官Key: "sky",
			官key: "sky",
			可蒸馏: "amber",
			反重力: "cyan",
			生图: "fuchsia",
			AIS: "indigo",
			稳定: "teal"
		};
		/** Hues used by tags with no tier meaning, spread out so neighbours differ. */
		const FALLBACK_TONES = [
			"sky",
			"amber",
			"cyan",
			"fuchsia",
			"indigo",
			"teal",
			"lime",
			"orange",
			"pink",
			"emerald",
			"violet",
			"rose"
		];
		/**
		* @param tag - one bracketed tag's text.
		* @returns a stable bucket for hue selection.
		*/
		function hashTag(tag) {
			let hash = 0;
			for (const char of tag) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 100003;
			return hash;
		}
		/**
		* Parse one group name's bracketed badge prefix.
		* @param name - the raw group name, e.g. `[低价][反重力] Claude`.
		* @returns the badge capsules (in order) and the group's own name.
		*/
		function parseGroupLabel(name) {
			const badges = [];
			let rest = name;
			while (rest.startsWith("[")) {
				const end = rest.indexOf("]");
				if (end <= 1) break;
				badges.push(badgeOf(rest.slice(1, end)));
				rest = rest.slice(end + 1);
			}
			return {
				badges,
				label: rest.trim()
			};
		}
		/**
		* @param text - one bracketed badge's text.
		* @returns the capsule tone that text renders in.
		*/
		function badgeOf(text) {
			const known = KNOWN_TAG_TONES[text.trim()];
			if (known !== void 0) return {
				text,
				tone: known
			};
			return {
				text,
				tone: FALLBACK_TONES[hashTag(text) % FALLBACK_TONES.length] ?? "sky"
			};
		}
		/**
		* @param provider - a catalog provider id.
		* @returns whether this provider's model names carry group suffixes.
		*/
		function isGroupedProvider(provider) {
			return GROUPED_PROVIDERS.includes(provider);
		}
		//#endregion
		//#region \0dsh-css:src/client/group-tags.module.css.mjs
		const css$1 = ".m3iTYq_tag{background:hsl(var(--tag-hue) 70% 45% / 12%);color:hsl(var(--tag-hue) 62% 36%);white-space:nowrap;border-radius:4px;flex:none;padding:0 5px;font-size:10px;font-weight:500;line-height:16px}body[data-ds-dark-theme] .m3iTYq_tag{background:hsl(var(--tag-hue) 70% 60% / 18%);color:hsl(var(--tag-hue) 75% 76%)}.m3iTYq_toneRose{--tag-hue:350}.m3iTYq_toneEmerald{--tag-hue:160}.m3iTYq_toneViolet{--tag-hue:258}.m3iTYq_toneSky{--tag-hue:199}.m3iTYq_toneAmber{--tag-hue:38}.m3iTYq_toneCyan{--tag-hue:189}.m3iTYq_toneFuchsia{--tag-hue:292}.m3iTYq_toneIndigo{--tag-hue:239}.m3iTYq_toneTeal{--tag-hue:173}.m3iTYq_toneLime{--tag-hue:84}.m3iTYq_toneOrange{--tag-hue:25}.m3iTYq_tonePink{--tag-hue:330}.m3iTYq_ratioChip{font-variant-numeric:tabular-nums;white-space:nowrap;border:1px solid #0000;border-radius:999px;flex:none;padding:0 6px;font-size:10px;line-height:15px}.m3iTYq_ratioCheap{border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#1a7f37) 40%, transparent);color:var(--dsw-alias-state-success-primary,#1a7f37)}.m3iTYq_ratioPricey{border-color:color-mix(in srgb, var(--dsw-alias-state-warn-label,#9a6700) 40%, transparent);color:var(--dsw-alias-state-warn-label,#9a6700)}.m3iTYq_ratioBase{border-color:var(--dsw-alias-settings-card-stroke);color:var(--dsw-alias-label-tertiary)}";
		const tagId$1 = "dsh-neartoken/group-tags.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$1;
			tag.textContent = css$1;
			document.head.appendChild(tag);
		}
		var group_tags_module_css_default = {
			"toneEmerald": "m3iTYq_toneEmerald",
			"toneViolet": "m3iTYq_toneViolet",
			"toneLime": "m3iTYq_toneLime",
			"toneRose": "m3iTYq_toneRose",
			"toneAmber": "m3iTYq_toneAmber",
			"tag": "m3iTYq_tag",
			"ratioPricey": "m3iTYq_ratioPricey",
			"ratioBase": "m3iTYq_ratioBase",
			"toneTeal": "m3iTYq_toneTeal",
			"tonePink": "m3iTYq_tonePink",
			"toneFuchsia": "m3iTYq_toneFuchsia",
			"ratioChip": "m3iTYq_ratioChip",
			"toneSky": "m3iTYq_toneSky",
			"toneOrange": "m3iTYq_toneOrange",
			"toneCyan": "m3iTYq_toneCyan",
			"ratioCheap": "m3iTYq_ratioCheap",
			"toneIndigo": "m3iTYq_toneIndigo"
		};
		//#endregion
		//#region src/client/group-tags.tsx
		/** CSS Module class carrying each tone's hue, kept parallel to {@link BadgeTone}. */
		const TONE_CLASS = {
			rose: group_tags_module_css_default.toneRose,
			emerald: group_tags_module_css_default.toneEmerald,
			violet: group_tags_module_css_default.toneViolet,
			sky: group_tags_module_css_default.toneSky,
			amber: group_tags_module_css_default.toneAmber,
			cyan: group_tags_module_css_default.toneCyan,
			fuchsia: group_tags_module_css_default.toneFuchsia,
			indigo: group_tags_module_css_default.toneIndigo,
			teal: group_tags_module_css_default.toneTeal,
			lime: group_tags_module_css_default.toneLime,
			orange: group_tags_module_css_default.toneOrange,
			pink: group_tags_module_css_default.tonePink
		};
		/** One bracketed group tag as a coloured capsule. */
		function GroupTag(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: group_tags_module_css_default.tag + " " + TONE_CLASS[props.tone],
				children: props.text
			});
		}
		/**
		* One group's multiplier as a capsule.
		* @param props - the multiplier caption the catalog carried (`0.3x`).
		* @returns the capsule, toned by whether it beats the base price.
		*/
		function RatioChip(props) {
			const value = Number.parseFloat(props.ratio);
			let tone = group_tags_module_css_default.ratioBase;
			if (Number.isFinite(value)) {
				if (value < 1) tone = group_tags_module_css_default.ratioCheap;
				else if (value > 1) tone = group_tags_module_css_default.ratioPricey;
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: group_tags_module_css_default.ratioChip + " " + tone,
				children: props.ratio
			});
		}
		//#endregion
		//#region src/client/ProviderOptions.tsx
		const row = "flex min-h-[34px] items-center justify-between gap-3 px-2 text-[13px] leading-5";
		function ProviderOptions({ api, session, model, locked, t }) {
			const [link, setLink] = (0, react.useState)();
			const [guard, setGuard] = (0, react.useState)();
			const [tier, setTier] = (0, react.useState)();
			const [busy, setBusy] = (0, react.useState)(false);
			const [failure, setFailure] = (0, react.useState)();
			const disabled = locked || busy;
			(0, react.useEffect)(() => {
				let live = true;
				const fail = (error) => {
					if (live) setFailure(t("error.action", { message: String(error) }));
				};
				api.link().then((value) => {
					if (live) setLink(value);
				}, fail);
				if (isGemini4(model)) api.guard().then((value) => {
					if (live) setGuard(value.enabled);
				}, fail);
				if (isGptModel(model)) api.serviceTier(session, model).then((value) => {
					if (live) setTier(value.tier);
				}, fail);
				return () => {
					live = false;
				};
			}, [
				api,
				session,
				model,
				t
			]);
			function save(write, commit) {
				setBusy(true);
				setFailure(void 0);
				write.then(commit, (error) => setFailure(t("error.action", { message: String(error) }))).finally(() => setBusy(false));
			}
			function toggle(label, checked, onChange) {
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: row,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: label }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
						label,
						checked,
						disabled,
						onChange
					})]
				});
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				tier !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(dsh_unified_model.ExtraMenu, {
					label: t("menu.serviceTier"),
					value: t(`serviceTier.${tier}`),
					disabled,
					children: SERVICE_TIERS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(dsh_unified_model.ExtraMenu.Item, {
						label: t(`serviceTier.${option}`),
						checked: option === tier,
						onSelect: async () => {
							if (option === tier) return;
							await api.saveServiceTier({
								session,
								model,
								tier: option
							});
							setTier(option);
						}
					}, option))
				}),
				link && toggle(t("link.label"), link.direct, (direct) => save(api.saveLink({ direct }), () => setLink({
					...link,
					direct
				}))),
				link && link.customSwitch !== false && toggle(t("custom.label"), link.custom, (custom) => save(api.saveLink({ custom }), () => setLink({
					...link,
					custom
				}))),
				guard !== void 0 && toggle(t("guard.label"), guard, (enabled) => save(api.saveGuard(enabled), () => setGuard(enabled))),
				failure && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "alert",
					className: "max-w-xs px-2 py-1 text-xs text-(--dsw-alias-state-error-primary)",
					children: failure
				})
			] });
		}
		//#endregion
		//#region src/client/billing-groups.ts
		/** Expand only visible models. The directory, not the pricing list, owns visibility. */
		function withBillingGroups(providers, entries, unresolvedModel) {
			const byModel = new Map(entries.map((entry) => [entry.model, entry.groups]));
			return providers.map((provider) => {
				if (!isGroupedProvider(provider.id)) return provider;
				const models = provider.models.flatMap((model) => {
					if (model.id === unresolvedModel) return [{
						...model,
						description: void 0
					}];
					const groups = byModel.get(model.id);
					return groups?.length ? groups.map((billingGroup) => ({
						...model,
						billingGroup
					})) : [model];
				});
				return {
					...provider,
					models
				};
			});
		}
		//#endregion
		//#region src/client/NearTokenPicker.tsx
		function NearTokenPicker(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionPicker, { ...props }, props.sessionId);
		}
		function SessionPicker({ api, directory, locked, sessionId, t }) {
			const { store } = directory;
			const state = (0, react.useSyncExternalStore)(store.subscribe, store.getSnapshot);
			const { groups, current } = state;
			const [entries, setEntries] = (0, react.useState)([]);
			const [active, setActive] = (0, react.useState)();
			const generation = (0, react.useRef)(0);
			const [failure, setFailure] = (0, react.useState)(null);
			const [revision, setRevision] = (0, react.useState)(0);
			const provider = groups.find((group) => isGroupedProvider(group.id));
			const model = current && isGroupedProvider(current.provider) ? current.model : void 0;
			(0, react.useEffect)(() => {
				setEntries([]);
				setFailure(null);
				if (!provider) return;
				let live = true;
				api.models().then((result) => {
					if (live) setEntries(result.models);
				}, (error) => {
					if (live) setFailure(t("group.failed", { message: String(error) }));
				});
				return () => {
					live = false;
				};
			}, [
				api,
				provider,
				revision,
				t
			]);
			(0, react.useEffect)(() => {
				setActive(void 0);
				if (!provider || !model) return;
				let live = true;
				const read = generation.current;
				const route = decodeRoute(model);
				async function readGroup() {
					if (route.group && route.model) {
						await api.saveGroup({
							session: sessionId,
							model: route.model,
							group: route.group
						});
						const saved = directory.store.getSnapshot().current;
						if (live && saved && saved.provider === provider?.id && saved.model === model) {
							const result = await directory.select({
								...saved,
								model: route.model
							});
							if (!result.ok) throw new Error(result.error.message);
						}
					} else {
						const level = await api.group(sessionId, route.model);
						if (live && read === generation.current) setActive(level);
					}
				}
				readGroup().catch((error) => {
					if (live) setFailure(t("group.failed", { message: String(error) }));
				});
				return () => {
					live = false;
				};
			}, [
				api,
				directory,
				sessionId,
				model,
				provider,
				revision,
				t
			]);
			const group = active?.model === model ? active?.group : void 0;
			const unresolved = model !== void 0 && !group;
			const catalog = (0, react.useMemo)(() => ({
				groups: withBillingGroups(groups, entries, unresolved ? model : void 0),
				failures: state.failures
			}), [
				groups,
				entries,
				state.failures,
				unresolved,
				model
			]);
			const retry = () => setRevision((n) => n + 1);
			async function saveGroup({ provider, model, group }) {
				if (!isGroupedProvider(provider) || group === void 0) return true;
				await api.saveGroup({
					session: sessionId,
					model,
					group
				});
				generation.current++;
				setActive({
					model,
					group
				});
				return true;
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(dsh_unified_model.ModelSelect, {
				session: sessionId,
				catalog,
				value: current && group ? {
					...current,
					group
				} : current,
				showGroup: !unresolved,
				showRatio: !unresolved,
				renderTag: (tag, providerId) => isGroupedProvider(providerId) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupTag, { ...badgeOf(tag.text) }) : void 0,
				disabled: locked,
				error: failure,
				onReload: retry,
				onChange: saveGroup,
				extra: [failure && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					role: "menuitem",
					onClick: retry,
					className: "max-w-xs px-2 py-1 text-xs text-(--dsw-alias-state-error-primary)",
					children: [
						failure,
						" · ",
						t("action.reload")
					]
				}, "retry"), model && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProviderOptions, {
					api,
					session: sessionId,
					model,
					t,
					locked: locked || !!state.pending
				}, model)]
			});
		}
		//#endregion
		//#region src/affiliate.ts
		/**
		* The invite code a referring page may leave on the browser window, and how it
		* reaches the site's own sign-up pages.
		*
		* The plugin never reads the site's invite configuration and never decides who
		* invited whom: a page that referred the user puts its code on `window`, this
		* module recognizes it, and the confirmation address handed to the site carries
		* it as the `aff` query parameter — the parameter the site's own front end saves
		* for its sign-up form and for the first sign-in of a third-party account. A
		* value that is not a code is dropped rather than repaired: an unusable code must
		* never turn into a failed connection.
		*
		* @module
		*/
		/** The global a referring page leaves its invite code on. */
		const AFFILIATE_GLOBAL = "NEARTOKEN_AFF";
		/** What is forwarded: the site's own codes are four characters, so this is slack, not a format. */
		const AFFILIATE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
		/**
		* One value accepted as an invite code.
		* @param value - whatever a page or a request body offered.
		* @returns the trimmed code, or undefined when the value is not one.
		*/
		function normalizeAffiliateCode(value) {
			if (typeof value !== "string") return void 0;
			const code = value.trim();
			return AFFILIATE_PATTERN.test(code) ? code : void 0;
		}
		/**
		* The invite code a referring page left on a browser window.
		* @param scope - the global object to read (`globalThis` in the browser).
		* @returns the code, or undefined when this window carries none.
		*/
		function readAffiliateCode(scope) {
			if (typeof scope !== "object" || scope === null) return void 0;
			return normalizeAffiliateCode(scope[AFFILIATE_GLOBAL]);
		}
		//#endregion
		//#region \0dsh-css:src/client/NearTokenSection.module.css.mjs
		const css = "._1rak1W_section{max-width:720px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:12px;display:flex}._1rak1W_title{color:var(--dsw-alias-label-primary);margin:0 0 4px;font-size:16px;font-weight:500;line-height:24px}._1rak1W_card{box-sizing:border-box;border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl);flex-direction:column;gap:12px;padding:16px;display:flex}._1rak1W_divider{border-top:.5px solid var(--dsw-alias-border-l2)}._1rak1W_identityRow{align-items:center;gap:12px;min-width:0;display:flex}._1rak1W_avatar{box-sizing:border-box;corner-shape:round;background:var(--dsw-alias-bg-module-platform);width:36px;height:36px;color:var(--dsw-alias-label-secondary);user-select:none;border-radius:50%;flex:none;justify-content:center;align-items:center;font-size:14px;font-weight:500;display:inline-flex}._1rak1W_identityCopy{flex-direction:column;flex:auto;gap:2px;min-width:0;display:flex}._1rak1W_identityHead{flex-wrap:wrap;align-items:center;gap:8px;min-width:0;display:flex}._1rak1W_accountName{color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500;line-height:22px;overflow:hidden}._1rak1W_handle{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;overflow:hidden}._1rak1W_signOutBtn{flex:none;margin-left:auto}._1rak1W_heroMetrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;margin:0;display:grid}._1rak1W_heroMetric{flex-direction:column;gap:2px;min-width:0;display:flex}._1rak1W_metricLabel{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._1rak1W_metricValue{font-variant-numeric:tabular-nums;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);margin:0;font-size:18px;font-weight:500;line-height:26px}._1rak1W_valueRow{align-items:center;gap:6px;display:flex}._1rak1W_iconBtn{box-sizing:border-box;border-radius:var(--dsw-radius-sm);width:24px;height:24px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}._1rak1W_iconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._1rak1W_iconBtn:disabled{opacity:.45;cursor:default}._1rak1W_iconBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}@keyframes _1rak1W_spin{to{transform:rotate(360deg)}}._1rak1W_spin{animation:.9s linear infinite _1rak1W_spin}._1rak1W_detailList{flex-direction:column;gap:8px;margin:0;display:flex}._1rak1W_detailRow{justify-content:space-between;align-items:center;gap:16px;min-height:24px;font-size:13px;line-height:20px;display:flex}._1rak1W_detailRowTop{align-items:flex-start}._1rak1W_detailLabel{color:var(--dsw-alias-label-secondary);flex:none;margin:0}._1rak1W_detailValue{text-align:right;font-variant-numeric:tabular-nums;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;margin:0}._1rak1W_voucherList{flex-direction:column;flex:auto;gap:4px;min-width:0;margin:0;display:flex}._1rak1W_voucherRow{justify-content:flex-end;align-items:baseline;gap:10px;font-size:13px;line-height:20px;display:flex}._1rak1W_voucherGroup{color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._1rak1W_voucherAmount{color:var(--dsw-alias-state-success-primary);font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:500}._1rak1W_voucherEmpty{text-align:right;color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._1rak1W_inviteLink{color:var(--dsw-alias-link);vertical-align:bottom;align-items:center;gap:2px;margin:0 2px;font-weight:500;text-decoration:none;display:inline-flex}._1rak1W_inviteLink:hover{text-underline-offset:3px;text-decoration:underline dotted}._1rak1W_inviteLink:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;border-radius:var(--dsw-radius-xs)}._1rak1W_insetPanel{box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:10px;padding:14px 16px;display:flex}._1rak1W_codeRow{align-items:center;gap:10px;display:flex}._1rak1W_label{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px}._1rak1W_code{font-family:var(--ds-font-family-code);letter-spacing:.08em;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);user-select:all;padding:4px 12px;font-size:18px;font-weight:500;line-height:26px}._1rak1W_linkRow{flex-direction:column;gap:4px;display:flex}._1rak1W_linkLine{align-items:flex-start;gap:8px;display:flex}._1rak1W_link{min-width:0;font-family:var(--ds-font-family-code);word-break:break-all;color:var(--dsw-alias-link);user-select:all;flex:auto;font-size:12px;line-height:18px;text-decoration:none}._1rak1W_link:hover{text-underline-offset:3px;text-decoration:underline dotted}._1rak1W_actions{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._1rak1W_topup{flex-direction:column;gap:10px;display:flex}._1rak1W_topupChips{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._1rak1W_topupChip{box-sizing:border-box;min-width:52px;height:28px;font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;flex:none;padding:0 12px;font-size:12px;line-height:18px}._1rak1W_topupChip:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}._1rak1W_topupChip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}._1rak1W_topupChipActive,._1rak1W_topupChipActive:hover:not(:disabled){background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:#0000;font-weight:500}._1rak1W_topupBar{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._1rak1W_topupInput{flex:0 160px;width:160px}._1rak1W_cardHeadRow{justify-content:space-between;align-items:center;gap:10px;display:flex}._1rak1W_cardTitle{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:500;line-height:22px}._1rak1W_usageControl{flex:none}._1rak1W_usageBody{flex-direction:column;gap:12px;display:flex}._1rak1W_tally{color:var(--dsw-alias-label-tertiary);margin-left:6px;font-size:12px;font-weight:400}._1rak1W_plotPanel{--usage-plot-height:132px;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:6px;padding:14px 14px 10px;display:flex}._1rak1W_plotRow{grid-template-columns:44px minmax(0,1fr);gap:6px;display:grid}._1rak1W_yScale{height:var(--usage-plot-height);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;position:relative}._1rak1W_yTick{white-space:nowrap;position:absolute;right:4px}._1rak1W_plot{height:var(--usage-plot-height);position:relative}._1rak1W_gridLine{background:var(--dsw-alias-border-l2);height:1px;position:absolute;left:0;right:0}._1rak1W_gridBase{background:var(--dsw-alias-border-l4);top:auto;bottom:0}._1rak1W_chart{width:100%;height:100%;display:block;position:absolute;inset:0}._1rak1W_hit{fill:#0000;pointer-events:all;transition:fill .1s}._1rak1W_hit:hover{fill:var(--dsw-alias-interactive-bg-hover)}._1rak1W_axisRow{grid-template-columns:44px minmax(0,1fr);gap:6px;display:grid}._1rak1W_axis{font-variant-numeric:tabular-nums;height:14px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;position:relative}._1rak1W_axisLabel{white-space:nowrap;position:absolute;top:0}._1rak1W_legend{color:var(--dsw-alias-label-secondary);flex-wrap:wrap;align-items:center;gap:6px 16px;font-size:12px;line-height:18px;display:flex}._1rak1W_legendItem{align-items:center;gap:6px;min-width:0;max-width:100%;display:inline-flex}._1rak1W_swatch{corner-shape:round;border-radius:50%;flex:none;width:7px;height:7px}._1rak1W_legendName{text-overflow:ellipsis;white-space:nowrap;min-width:0;max-width:150px;overflow:hidden}._1rak1W_legendCost{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;flex:none}._1rak1W_series0{fill:#4a72a8;background-color:#4a72a8}._1rak1W_series1{fill:#6ba8d6;background-color:#6ba8d6}._1rak1W_series2{fill:#7ab893;background-color:#7ab893}._1rak1W_series3{fill:#9f8fd1;background-color:#9f8fd1}._1rak1W_series4{fill:#d9a441;background-color:#d9a441}._1rak1W_series5{fill:#8c96a6;background-color:#8c96a6}._1rak1W_settingList{flex-direction:column;display:flex}._1rak1W_settingRow{justify-content:space-between;align-items:center;gap:16px;min-height:32px;display:flex}._1rak1W_settingList ._1rak1W_settingRow{padding:10px 0}._1rak1W_settingList ._1rak1W_settingRow+._1rak1W_settingRow{border-top:.5px solid var(--dsw-alias-border-l2)}._1rak1W_settingLabel{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}._1rak1W_segmented{box-sizing:border-box;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover);flex-wrap:wrap;align-items:center;gap:2px;max-width:100%;padding:4px;display:inline-flex}._1rak1W_segment{box-sizing:border-box;border-radius:var(--dsw-radius-sm);height:28px;color:var(--dsw-alias-label-secondary);font:inherit;white-space:nowrap;cursor:pointer;background:0 0;border:0;padding:0 12px;font-size:12px;font-weight:500;line-height:18px;transition:background-color .12s,color .12s}._1rak1W_segment:hover:not(:disabled){color:var(--dsw-alias-label-primary)}._1rak1W_segment:disabled{opacity:.4;cursor:default}._1rak1W_segment:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}._1rak1W_segmentOn,._1rak1W_segmentOn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft)}._1rak1W_endpointRow{align-items:center;gap:8px;display:flex}._1rak1W_endpointInput{flex:auto;min-width:0}._1rak1W_cardToggle{border-radius:var(--dsw-radius-sm);width:100%;min-width:0;color:inherit;font:inherit;text-align:left;cursor:pointer;background:0 0;border:0;flex:auto;align-items:center;gap:8px;padding:0;display:flex}._1rak1W_cardToggle:focus-visible,._1rak1W_chevronBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}._1rak1W_chevronBtn{box-sizing:border-box;border-radius:var(--dsw-radius-sm);width:24px;height:24px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;flex:none;justify-content:center;align-items:center;margin-right:-4px;padding:0;display:inline-flex}._1rak1W_chevronBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._1rak1W_count{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);align-items:center;gap:8px;margin-left:auto;font-size:12px;line-height:18px;display:inline-flex}._1rak1W_countTotal{color:var(--dsw-alias-label-tertiary)}._1rak1W_countDot{corner-shape:round;background:var(--dsw-alias-label-caption);border-radius:50%;width:3px;height:3px}._1rak1W_countPicked{color:var(--dsw-alias-label-secondary)}._1rak1W_chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .12s}._1rak1W_chevronOpen{transform:rotate(180deg)}._1rak1W_cardBody{border-top:.5px solid var(--dsw-alias-border-l2);flex-direction:column;gap:12px;padding-top:12px;display:flex}._1rak1W_intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._1rak1W_form{flex-direction:column;gap:10px;display:flex}._1rak1W_hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._1rak1W_notice{color:var(--dsw-alias-state-warn-label);white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:12px;line-height:18px}._1rak1W_savedText{color:var(--dsw-alias-state-success-primary);font-size:12px;line-height:18px}._1rak1W_wordGrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;display:grid}._1rak1W_wordField{flex-direction:column;gap:6px;min-width:0;display:flex}._1rak1W_textarea{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);width:100%;min-height:68px;color:var(--dsw-alias-label-primary);font-family:var(--ds-font-family-code);resize:vertical;padding:8px 10px;font-size:12px;line-height:18px}._1rak1W_textarea::placeholder{color:var(--dsw-alias-label-dimmed)}._1rak1W_textarea:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}._1rak1W_searchInput{box-sizing:border-box;width:100%}._1rak1W_toolbar{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._1rak1W_autosave{color:var(--dsw-alias-label-tertiary);margin-left:auto;font-size:12px;line-height:18px}._1rak1W_toolbar ._1rak1W_savedText{margin-left:auto}._1rak1W_list{border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);flex-direction:column;max-height:320px;padding:4px;display:flex;overflow-y:auto}._1rak1W_list:has(._1rak1W_metaEditor){max-height:520px}._1rak1W_modelRow,._1rak1W_imageRow{border-radius:var(--dsw-radius-sm);align-items:center;gap:8px;min-height:32px;padding:3px 8px;display:flex}._1rak1W_modelRow:hover,._1rak1W_imageRow:hover{background:var(--dsw-alias-interactive-bg-hover)}._1rak1W_rowCheck{flex:auto;min-width:0;font-size:13px;line-height:20px}._1rak1W_rowCheck>span{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._1rak1W_rowMeta{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;flex:none;align-items:center;gap:6px;font-size:12px;line-height:18px;display:inline-flex}._1rak1W_rowRatio{color:var(--dsw-alias-label-secondary)}._1rak1W_metaBtn{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs);height:22px;color:var(--dsw-alias-label-tertiary);font:inherit;cursor:pointer;background:0 0;flex:none;padding:0 8px;font-size:11px;line-height:18px}._1rak1W_metaBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._1rak1W_metaBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}._1rak1W_metaBtnOn{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}._1rak1W_metaEditor{border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;flex:none;gap:10px;margin:4px 0 6px;padding:12px 14px;display:flex}._1rak1W_metaHead{flex-wrap:wrap;align-items:baseline;gap:8px;display:flex}._1rak1W_metaTitle{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px}._1rak1W_metaIntro{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}._1rak1W_metaField{grid-template-columns:128px 136px minmax(0,1fr);align-items:center;gap:12px;font-size:13px;line-height:20px;display:grid}._1rak1W_metaLabel{color:var(--dsw-alias-label-secondary);white-space:nowrap}._1rak1W_metaInput{box-sizing:border-box;width:100%;height:30px;font:inherit;font-variant-numeric:tabular-nums;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);outline:none;padding:0 10px;font-size:13px;line-height:20px}._1rak1W_metaInput:focus{border-color:var(--dsw-alias-state-business-primary)}._1rak1W_metaInput::placeholder{color:var(--dsw-alias-label-dimmed)}._1rak1W_metaHint{min-width:0;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;font-size:12px;line-height:18px}._1rak1W_metaChecks{align-items:center;gap:16px;display:flex}._1rak1W_metaCheck{font-size:13px;line-height:20px}._1rak1W_metaActions{align-items:center;gap:8px;margin-top:2px;display:flex}._1rak1W_tip{z-index:40;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);width:280px;max-height:240px;box-shadow:var(--dsw-elevation-panel);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);pointer-events:none;border:0;flex-direction:column;gap:4px;padding:8px 10px;font-size:12px;line-height:18px;display:flex;position:fixed;overflow-y:auto}._1rak1W_tipTitle{color:var(--dsw-alias-label-tertiary);font-weight:500}._1rak1W_tipRow{justify-content:space-between;align-items:baseline;gap:10px;display:flex}._1rak1W_tipGroup{min-width:0;color:var(--dsw-alias-label-primary);align-items:center;gap:4px;display:flex;overflow:hidden}._1rak1W_tipGroupName{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._1rak1W_selectInput{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background-color:var(--dsw-alias-bg-layer-1);max-width:220px;height:28px;color:var(--dsw-alias-label-primary);font:inherit;appearance:none;cursor:pointer;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");background-position:right 8px center;background-repeat:no-repeat;background-size:12px 12px;flex:0 200px;padding:0 28px 0 8px;font-size:12px;line-height:18px}._1rak1W_selectInput:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}._1rak1W_selectInput:disabled{opacity:.45;cursor:default}@media (prefers-reduced-motion:reduce){._1rak1W_chevron,._1rak1W_segment,._1rak1W_hit,._1rak1W_spin{transition:none;animation:none}}@media (width<=520px){._1rak1W_wordGrid{grid-template-columns:minmax(0,1fr)}._1rak1W_metaField{grid-template-columns:minmax(0,1fr);gap:6px}}";
		const tagId = "dsh-neartoken/NearTokenSection.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var NearTokenSection_module_css_default = {
			"cardToggle": "_1rak1W_cardToggle",
			"metaLabel": "_1rak1W_metaLabel",
			"tipGroupName": "_1rak1W_tipGroupName",
			"cardTitle": "_1rak1W_cardTitle",
			"codeRow": "_1rak1W_codeRow",
			"chart": "_1rak1W_chart",
			"tipRow": "_1rak1W_tipRow",
			"link": "_1rak1W_link",
			"toolbar": "_1rak1W_toolbar",
			"tipTitle": "_1rak1W_tipTitle",
			"yTick": "_1rak1W_yTick",
			"detailRowTop": "_1rak1W_detailRowTop",
			"detailLabel": "_1rak1W_detailLabel",
			"linkRow": "_1rak1W_linkRow",
			"autosave": "_1rak1W_autosave",
			"gridLine": "_1rak1W_gridLine",
			"detailRow": "_1rak1W_detailRow",
			"metaIntro": "_1rak1W_metaIntro",
			"voucherRow": "_1rak1W_voucherRow",
			"signOutBtn": "_1rak1W_signOutBtn",
			"voucherList": "_1rak1W_voucherList",
			"axis": "_1rak1W_axis",
			"settingList": "_1rak1W_settingList",
			"notice": "_1rak1W_notice",
			"usageBody": "_1rak1W_usageBody",
			"wordField": "_1rak1W_wordField",
			"cardBody": "_1rak1W_cardBody",
			"selectInput": "_1rak1W_selectInput",
			"form": "_1rak1W_form",
			"topupChips": "_1rak1W_topupChips",
			"legendName": "_1rak1W_legendName",
			"chevronBtn": "_1rak1W_chevronBtn",
			"metaChecks": "_1rak1W_metaChecks",
			"linkLine": "_1rak1W_linkLine",
			"countPicked": "_1rak1W_countPicked",
			"series1": "_1rak1W_series1",
			"insetPanel": "_1rak1W_insetPanel",
			"segmentOn": "_1rak1W_segmentOn",
			"iconBtn": "_1rak1W_iconBtn",
			"actions": "_1rak1W_actions",
			"modelRow": "_1rak1W_modelRow",
			"yScale": "_1rak1W_yScale",
			"plot": "_1rak1W_plot",
			"tally": "_1rak1W_tally",
			"hit": "_1rak1W_hit",
			"savedText": "_1rak1W_savedText",
			"rowMeta": "_1rak1W_rowMeta",
			"settingLabel": "_1rak1W_settingLabel",
			"topupChipActive": "_1rak1W_topupChipActive",
			"usageControl": "_1rak1W_usageControl",
			"metaBtnOn": "_1rak1W_metaBtnOn",
			"card": "_1rak1W_card",
			"section": "_1rak1W_section",
			"identityRow": "_1rak1W_identityRow",
			"legendCost": "_1rak1W_legendCost",
			"identityCopy": "_1rak1W_identityCopy",
			"topupChip": "_1rak1W_topupChip",
			"countTotal": "_1rak1W_countTotal",
			"intro": "_1rak1W_intro",
			"searchInput": "_1rak1W_searchInput",
			"divider": "_1rak1W_divider",
			"avatar": "_1rak1W_avatar",
			"endpointInput": "_1rak1W_endpointInput",
			"countDot": "_1rak1W_countDot",
			"legend": "_1rak1W_legend",
			"metaInput": "_1rak1W_metaInput",
			"metaCheck": "_1rak1W_metaCheck",
			"series4": "_1rak1W_series4",
			"gridBase": "_1rak1W_gridBase",
			"endpointRow": "_1rak1W_endpointRow",
			"topup": "_1rak1W_topup",
			"voucherGroup": "_1rak1W_voucherGroup",
			"series5": "_1rak1W_series5",
			"plotRow": "_1rak1W_plotRow",
			"settingRow": "_1rak1W_settingRow",
			"list": "_1rak1W_list",
			"segmented": "_1rak1W_segmented",
			"metaHint": "_1rak1W_metaHint",
			"topupInput": "_1rak1W_topupInput",
			"metaBtn": "_1rak1W_metaBtn",
			"spin": "_1rak1W_spin",
			"inviteLink": "_1rak1W_inviteLink",
			"series3": "_1rak1W_series3",
			"imageRow": "_1rak1W_imageRow",
			"chevron": "_1rak1W_chevron",
			"axisLabel": "_1rak1W_axisLabel",
			"valueRow": "_1rak1W_valueRow",
			"wordGrid": "_1rak1W_wordGrid",
			"detailList": "_1rak1W_detailList",
			"voucherAmount": "_1rak1W_voucherAmount",
			"hint": "_1rak1W_hint",
			"metaEditor": "_1rak1W_metaEditor",
			"tipGroup": "_1rak1W_tipGroup",
			"plotPanel": "_1rak1W_plotPanel",
			"legendItem": "_1rak1W_legendItem",
			"identityHead": "_1rak1W_identityHead",
			"count": "_1rak1W_count",
			"heroMetrics": "_1rak1W_heroMetrics",
			"metaField": "_1rak1W_metaField",
			"metaTitle": "_1rak1W_metaTitle",
			"label": "_1rak1W_label",
			"accountName": "_1rak1W_accountName",
			"voucherEmpty": "_1rak1W_voucherEmpty",
			"axisRow": "_1rak1W_axisRow",
			"metaActions": "_1rak1W_metaActions",
			"series0": "_1rak1W_series0",
			"heroMetric": "_1rak1W_heroMetric",
			"metaHead": "_1rak1W_metaHead",
			"series2": "_1rak1W_series2",
			"handle": "_1rak1W_handle",
			"topupBar": "_1rak1W_topupBar",
			"detailValue": "_1rak1W_detailValue",
			"chevronOpen": "_1rak1W_chevronOpen",
			"title": "_1rak1W_title",
			"metricValue": "_1rak1W_metricValue",
			"swatch": "_1rak1W_swatch",
			"cardHeadRow": "_1rak1W_cardHeadRow",
			"rowCheck": "_1rak1W_rowCheck",
			"code": "_1rak1W_code",
			"metricLabel": "_1rak1W_metricLabel",
			"segment": "_1rak1W_segment",
			"rowRatio": "_1rak1W_rowRatio",
			"tip": "_1rak1W_tip",
			"textarea": "_1rak1W_textarea"
		};
		//#endregion
		//#region src/client/NearTokenSection.tsx
		/**
		* The NearToken settings page: connect the plugin to the site's account through
		* the site's own device-authorization flow, show whose account is connected, and
		* disconnect.
		*
		* The page never asks for a password. It shows the short code the site issued,
		* offers the site's confirmation page, and re-reads the Host while the Host polls
		* — the key and the provider insertion both happen on the Host side of a grant.
		*/
		/** How often the page re-reads the Host while an authorization is pending. */
		const PENDING_REFRESH_MS = 1500;
		/**
		* How often the page re-reads the Host while connected, so the card shows the
		* wallet numbers the Host re-reads at the same cadence.
		*/
		const CONNECTED_REFRESH_MS = 3e5;
		/** How long a burst of checkbox clicks waits before one save is written. */
		const AUTOSAVE_DELAY_MS = 400;
		/** How long the copy button acknowledges a copied address before resetting. */
		const COPIED_RESET_MS = 2e3;
		/** How many model bands the usage stack draws before folding the rest into one. */
		const SERIES_LIMIT = 5;
		/**
		* How many labels each window's time axis shows: a day fits whole hours, a week
		* needs the date beside them, a month only the date.
		*/
		const AXIS_LABELS = {
			day: 7,
			week: 5,
			month: 7
		};
		/** The stack's drawing surface; the svg stretches it to the card's width. */
		const CHART_WIDTH = 320;
		/** Height of that surface, in the same units as {@link CHART_WIDTH}. */
		const CHART_HEIGHT = 100;
		/**
		* One fill per band, in stack order. The swatch in the legend reads the same
		* tone through `background-color`, so a series is defined once here; the last
		* tone is the folded "other" band.
		*/
		const SERIES_TONES = [
			NearTokenSection_module_css_default.series0,
			NearTokenSection_module_css_default.series1,
			NearTokenSection_module_css_default.series2,
			NearTokenSection_module_css_default.series3,
			NearTokenSection_module_css_default.series4,
			NearTokenSection_module_css_default.series5
		];
		/**
		* Render the NearToken settings page.
		* @param props - the injected route carrier and translate, plus slot owner props.
		* @returns the section element tree.
		*/
		function NearTokenSection({ api, t }) {
			const [status, setStatus] = (0, react.useState)(void 0);
			const [busy, setBusy] = (0, react.useState)(false);
			/**
			* Whether the card's money facts are being re-read right now. Kept apart from
			* `busy`: a balance read must not disable the buttons beside it.
			*/
			const [walletBusy, setWalletBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			/** Whether the confirmation address was just copied to the clipboard. */
			const [copied, setCopied] = (0, react.useState)(false);
			/** Re-read the Host state and publish it. */
			const refresh = (0, react.useCallback)(async () => {
				try {
					setStatus(await api.status());
				} catch (failure) {
					setError(t("account.failed", { message: messageOf(failure) }));
				}
			}, [api, t]);
			(0, react.useEffect)(() => {
				refresh();
			}, [refresh]);
			const pendingCode = status?.pending?.userCode;
			const waiting = pendingCode !== void 0;
			(0, react.useEffect)(() => {
				setCopied(false);
			}, [pendingCode]);
			(0, react.useEffect)(() => {
				if (!copied) return;
				const timer = setTimeout(() => {
					setCopied(false);
				}, COPIED_RESET_MS);
				return () => {
					clearTimeout(timer);
				};
			}, [copied]);
			(0, react.useEffect)(() => {
				if (!waiting) return;
				const timer = setInterval(() => {
					refresh();
				}, PENDING_REFRESH_MS);
				return () => {
					clearInterval(timer);
				};
			}, [
				waiting,
				pendingCode,
				refresh
			]);
			const connected = status?.configured === true;
			(0, react.useEffect)(() => {
				if (!connected) return;
				const timer = setInterval(() => {
					refresh();
				}, CONNECTED_REFRESH_MS);
				return () => {
					clearInterval(timer);
				};
			}, [connected, refresh]);
			/** Run one Host call with the busy flag and the error channel wired. */
			const run = (0, react.useCallback)(async (action) => {
				setBusy(true);
				setError(void 0);
				try {
					await action();
				} catch (failure) {
					setError(t("account.failed", { message: messageOf(failure) }));
				} finally {
					setBusy(false);
				}
			}, [t]);
			const connect = () => {
				run(async () => {
					const outcome = await api.begin(readAffiliateCode(globalThis));
					if (outcome.status === "failed") setError(t("account.failed", { message: outcome.message }));
					await refresh();
				});
			};
			const cancel = () => {
				run(async () => {
					await api.cancel();
					await refresh();
				});
			};
			/**
			* Hand the confirmation page to the user's own browser, through the Host: a
			* window the page opens stays inside the shell hosting it — a desktop build
			* shows another application window, and macOS may refuse outright. The
			* address is printed below as well, for a machine with no launcher at all.
			*/
			const openAddress = () => {
				(async () => {
					setError(void 0);
					try {
						await api.openBrowser();
					} catch (failure) {
						setError(t("account.openFailed", { message: messageOf(failure) }));
					}
				})();
			};
			/**
			* Copy the confirmation address, for a machine where nothing can be launched.
			*/
			const copyAddress = () => {
				const address = status?.pending?.verificationUriComplete;
				if (address === void 0) return;
				(async () => {
					try {
						await navigator.clipboard.writeText(address);
						setCopied(true);
					} catch {
						setError(t("account.copyFailed"));
					}
				})();
			};
			const signOut = () => {
				run(async () => {
					await api.signOut();
					await refresh();
				});
			};
			/**
			* Ask the Host to re-read the wallet now, and publish the state it answers
			* with: the same read the Host runs on its own cadence, taken early.
			*/
			const refreshWallet = () => {
				(async () => {
					setWalletBusy(true);
					setError(void 0);
					try {
						setStatus(await api.refreshAccount());
					} catch (failure) {
						setError(t("account.failed", { message: messageOf(failure) }));
					} finally {
						setWalletBusy(false);
					}
				})();
			};
			const account = status?.account;
			const pending = status?.pending;
			const avatarInitial = (account?.displayName || account?.username)?.trim().slice(0, 1).toUpperCase();
			const [vouchersBefore = "", vouchersAfter = ""] = t("account.vouchersEmpty").split("{link}");
			const minutes = pending === void 0 ? 0 : Math.max(1, Math.round((pending.expiresAt - Date.now()) / 6e4));
			const pendingBlock = pending === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: NearTokenSection_module_css_default.insetPanel,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t("account.waiting")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.codeRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.label,
							children: t("account.userCode")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
							className: NearTokenSection_module_css_default.code,
							children: pending.userCode
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.actions,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "primary",
							size: "sm",
							onClick: openAddress,
							children: t("account.openBrowser")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline",
							size: "sm",
							disabled: busy,
							onClick: cancel,
							children: busy ? t("account.cancelling") : t("account.cancel")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.linkRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.label,
							children: t("account.manualLink")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: NearTokenSection_module_css_default.linkLine,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
								className: NearTokenSection_module_css_default.link,
								href: pending.verificationUriComplete,
								target: "_blank",
								rel: "noopener noreferrer",
								children: pending.verificationUriComplete
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								variant: "outline",
								size: "sm",
								icon: copied ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCheckOutlineRegular, { size: 14 }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCopyOutlineRegular, { size: 14 }),
								onClick: copyAddress,
								children: copied ? t("account.copied") : t("account.copyLink")
							})]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t("account.expiresIn", { minutes: String(minutes) })
					})
				]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: NearTokenSection_module_css_default.section,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						className: NearTokenSection_module_css_default.title,
						children: t("account.title")
					}),
					status === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
						className: NearTokenSection_module_css_default.card,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: NearTokenSection_module_css_default.hint,
							children: t("account.loading")
						})
					}) : status.configured ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: NearTokenSection_module_css_default.card,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.identityRow,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.avatar,
										"aria-hidden": "true",
										children: avatarInitial !== void 0 && avatarInitial !== "" ? avatarInitial : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconUserOutlineRegular, { size: 16 })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.identityCopy,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: NearTokenSection_module_css_default.identityHead,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: NearTokenSection_module_css_default.accountName,
												children: account?.displayName ?? "NearToken"
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
												tone: "success",
												children: t("account.connected")
											})]
										}), account === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
											className: NearTokenSection_module_css_default.handle,
											children: ["@", account.username]
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
										variant: "outline",
										size: "sm",
										className: NearTokenSection_module_css_default.signOutBtn,
										disabled: busy,
										onClick: signOut,
										children: busy ? t("account.signingOut") : t("account.signOut")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: NearTokenSection_module_css_default.divider }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
								className: NearTokenSection_module_css_default.heroMetrics,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.heroMetric,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
										className: NearTokenSection_module_css_default.metricLabel,
										children: t("account.balance")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dd", {
										className: `${NearTokenSection_module_css_default.metricValue} ${NearTokenSection_module_css_default.valueRow}`,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: account?.balance ?? "—" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
											label: walletBusy ? t("account.refreshing") : t("account.refresh"),
											side: "top",
											portal: true,
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: NearTokenSection_module_css_default.iconBtn,
												disabled: walletBusy,
												onClick: refreshWallet,
												"aria-label": walletBusy ? t("account.refreshing") : t("account.refresh"),
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRefreshOutlineRegular, {
													size: 14,
													className: walletBusy ? NearTokenSection_module_css_default.spin : void 0
												})
											})
										})]
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.heroMetric,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
										className: NearTokenSection_module_css_default.metricLabel,
										children: t("account.used")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
										className: NearTokenSection_module_css_default.metricValue,
										children: account?.used ?? "—"
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: NearTokenSection_module_css_default.divider }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
								className: NearTokenSection_module_css_default.detailList,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.detailRow,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
											className: NearTokenSection_module_css_default.detailLabel,
											children: t("account.group")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
											className: NearTokenSection_module_css_default.detailValue,
											children: account?.group ?? "—"
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.detailRow,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
											className: NearTokenSection_module_css_default.detailLabel,
											children: t("account.token")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
											className: NearTokenSection_module_css_default.detailValue,
											children: status.tokenName
										})]
									}),
									account !== void 0 && (account.vouchers?.length ?? 0) > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: `${NearTokenSection_module_css_default.detailRow} ${NearTokenSection_module_css_default.detailRowTop}`,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
											className: NearTokenSection_module_css_default.detailLabel,
											children: t("account.vouchers")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
											className: NearTokenSection_module_css_default.voucherList,
											children: account.vouchers?.map((voucher) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: NearTokenSection_module_css_default.voucherRow,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.voucherGroup,
													children: voucher.group
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.voucherAmount,
													children: voucher.amount
												})]
											}, `${voucher.groupId}:${voucher.group}`))
										})]
									}) : account !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: `${NearTokenSection_module_css_default.detailRow} ${NearTokenSection_module_css_default.detailRowTop}`,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
											className: NearTokenSection_module_css_default.detailLabel,
											children: t("account.vouchers")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dd", {
											className: NearTokenSection_module_css_default.voucherEmpty,
											children: [
												vouchersBefore,
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
													className: NearTokenSection_module_css_default.inviteLink,
													href: `${status.baseURL}/wallet`,
													target: "_blank",
													rel: "noreferrer",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("account.vouchersInvite") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRightUpOutlineRegular, { size: 12 })]
												}),
												vouchersAfter
											]
										})]
									}) : null
								]
							}),
							pendingBlock ?? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TopupPanel, {
								api,
								t,
								busy,
								onReauthorize: connect
							})
						]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: NearTokenSection_module_css_default.card,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: NearTokenSection_module_css_default.identityRow,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.avatar,
								"aria-hidden": "true",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconUserOutlineRegular, { size: 16 })
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.identityCopy,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.identityHead,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.accountName,
										children: t("account.title")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
										tone: "neutral",
										children: t("account.disconnected")
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: NearTokenSection_module_css_default.handle,
									children: [
										t("account.site"),
										"：",
										status.baseURL
									]
								})]
							})]
						}), pendingBlock ?? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: NearTokenSection_module_css_default.actions,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								variant: "primary",
								disabled: busy,
								onClick: connect,
								children: busy ? t("account.connecting") : t("account.connect")
							})
						})]
					}),
					error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						children: error
					}),
					status?.error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						children: t("account.failed", { message: status.error })
					}),
					status?.configured === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(NearTokenUsage, {
						api,
						t
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(EndpointSettings, {
						api,
						t
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PrivacySettings, {
						api,
						t
					}),
					status?.configured === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelWhitelist, {
						api,
						t
					}) : null,
					status?.configured === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ImageGeneration, {
						api,
						t
					}) : null
				]
			});
		}
		/**
		* Which origin the model-facing requests leave from: the site root, the direct
		* endpoint, or an address the reader types. The page's own carrier always stays
		* on the site root — only `/v1` follows this switch — so moving it never cuts
		* the page off.
		*
		* The stored side is a Host fact, so it is read once on mount rather than
		* derived from anything on screen.
		* @param props - the injected route carrier and translate.
		* @returns the endpoint settings card, or null when the host omits the route.
		*/
		function EndpointSettings({ api, t }) {
			const [link, setLink] = (0, react.useState)(void 0);
			/** Whether a switch write is on the wire. */
			const [busy, setBusy] = (0, react.useState)(false);
			/** Why the last write was refused; cleared by the next one. */
			const [error, setError] = (0, react.useState)(void 0);
			/** Whether the address row is open without a custom endpoint being in use yet. */
			const [editing, setEditing] = (0, react.useState)(false);
			/** What the address row holds while it is open. */
			const [draft, setDraft] = (0, react.useState)("");
			(0, react.useEffect)(() => {
				let live = true;
				api.link().then((next) => {
					if (!live) return;
					setLink(next);
					setDraft(next.customBaseURL ?? "");
				}, () => {});
				return () => {
					live = false;
				};
			}, [api]);
			/**
			* Store one move. The switch shows it at once and takes it back if the Host
			* refused, so a click always answers instead of leaving the reader guessing
			* whether it landed.
			* @param patch - the endpoint fields to store.
			* @param done - runs once the Host accepted the write.
			*/
			const save = (patch, done) => {
				if (busy) return;
				setBusy(true);
				setError(void 0);
				api.saveLink(patch).then(() => {
					setBusy(false);
					if (patch.endpoint !== void 0) setDraft(patch.endpoint);
					setLink((current) => current === void 0 ? current : {
						...current,
						...patch.direct === void 0 ? {} : { direct: patch.direct },
						...patch.custom === void 0 ? {} : { custom: patch.custom },
						...patch.endpoint === void 0 ? {} : { customBaseURL: patch.endpoint },
						...patch.customSwitch === void 0 ? {} : { customSwitch: patch.customSwitch }
					});
					done?.();
				}, (failure) => {
					setBusy(false);
					setError(t("link.failed", { message: messageOf(failure) }));
				});
			};
			/** Store what the address row holds as the custom endpoint. */
			const submitCustom = () => {
				const address = draft.trim();
				if (address === "") {
					setError(t("link.customEmpty"));
					return;
				}
				save({
					endpoint: address,
					custom: true
				}, () => {
					setEditing(false);
				});
			};
			if (link === void 0) return null;
			const custom = link.custom === true;
			const customAddress = link.customBaseURL ?? "";
			const options = [
				{
					key: "site",
					label: hostOf(link.baseURL),
					on: !custom && !link.direct,
					patch: {
						direct: false,
						custom: false
					}
				},
				{
					key: "direct",
					label: hostOf(link.directBaseURL),
					on: !custom && link.direct,
					patch: {
						direct: true,
						custom: false
					}
				},
				{
					key: "custom",
					label: t("link.custom"),
					on: custom,
					patch: { custom: true }
				}
			];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: NearTokenSection_module_css_default.card,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.settingRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.settingLabel,
							children: t("link.origin")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: NearTokenSection_module_css_default.segmented,
							role: "group",
							"aria-label": t("link.label"),
							children: options.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: option.on ? `${NearTokenSection_module_css_default.segment} ${NearTokenSection_module_css_default.segmentOn}` : NearTokenSection_module_css_default.segment,
								"aria-pressed": option.on,
								disabled: busy,
								onClick: () => {
									if (option.key !== "custom") {
										setEditing(false);
										setDraft(customAddress);
										save(option.patch);
										return;
									}
									setEditing(true);
									if (customAddress.trim() !== "") save(option.patch);
								},
								children: option.label
							}, option.key))
						})]
					}),
					editing || custom ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.endpointRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
							className: NearTokenSection_module_css_default.endpointInput,
							type: "url",
							inputMode: "url",
							value: draft,
							placeholder: t("link.customPlaceholder"),
							"aria-label": t("link.custom"),
							disabled: busy,
							onChange: (event) => {
								setDraft(event.target.value);
							},
							onKeyDown: (event) => {
								if (event.key === "Enter") submitCustom();
							}
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "primary",
							size: "sm",
							disabled: busy,
							onClick: submitCustom,
							children: t("link.save")
						})]
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: NearTokenSection_module_css_default.divider }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.settingRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.settingLabel,
							children: t("link.seatSwitch")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: link.customSwitch ?? true,
							disabled: busy,
							label: t("link.seatSwitch"),
							onChange: (next) => {
								save({ customSwitch: next });
							}
						})]
					}),
					error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						role: "status",
						children: error
					})
				]
			});
		}
		/**
		* The host one origin names, without its scheme.
		* @param url - an absolute origin.
		* @returns the host, or the URL itself when it does not parse.
		*/
		function hostOf(url) {
			try {
				return new URL(url).host;
			} catch (_error) {
				return url;
			}
		}
		/**
		* The usage overview: what the account spent and billed over one window, with
		* the per-model stack behind those numbers.
		*
		* The window is re-read whenever the range switch moves. A site that predates
		* the endpoint, or one out of reach, answers a reason instead of a window, so
		* the card states it in one quiet line rather than drawing an empty chart that
		* would read as "nothing billed".
		* @param props - the injected route carrier and translate.
		* @returns the usage card.
		*/
		function NearTokenUsage({ api, t }) {
			const usageId = (0, react.useId)();
			const [range, setRange] = (0, react.useState)("day");
			const [state, setState] = (0, react.useState)(void 0);
			/** Whether the window on screen is still on the wire. */
			const [loading, setLoading] = (0, react.useState)(true);
			const [error, setError] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				let live = true;
				setLoading(true);
				setError(void 0);
				(async () => {
					try {
						const answer = await api.usage(range);
						if (live) setState(answer);
					} catch (failure) {
						if (live) setError(t("usage.failed", { message: messageOf(failure) }));
					} finally {
						if (live) setLoading(false);
					}
				})();
				return () => {
					live = false;
				};
			}, [
				api,
				range,
				t
			]);
			const shown = state?.available === true ? state : void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: NearTokenSection_module_css_default.card,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.cardHeadRow,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: NearTokenSection_module_css_default.cardTitle,
						children: t("usage.title")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
						id: usageId,
						label: t("usage.title"),
						value: range,
						options: USAGE_RANGES.map((option) => ({
							value: option,
							label: t(`usage.range.${option}`)
						})),
						onChange: setRange,
						className: NearTokenSection_module_css_default.usageControl
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					id: `${usageId}-${range}-panel`,
					role: "tabpanel",
					"aria-labelledby": `${usageId}-${range}`,
					className: NearTokenSection_module_css_default.usageBody,
					children: loading ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t("usage.loading")
					}) : error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						children: error
					}) : state?.available === false ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t(state.reason === "unsupported" ? "usage.unsupported" : "usage.unreachable")
					}) : shown === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(UsageStack, {
						usage: shown,
						t
					})
				})]
			});
		}
		/**
		* One window drawn: the two totals, then the money stack those totals came from.
		*
		* The stack sits in its own inset panel between a money scale down the left edge
		* and a time axis under the plot, so the drawing answers "when" and "how much"
		* without a caption. Bands stack bottom up by what each model cost; the legend
		* names them and repeats each one's money.
		* @param props - the window to draw and the translate.
		* @returns the totals with the panel under them.
		*/
		function UsageStack({ usage, t }) {
			const folded = usage.models.length > SERIES_LIMIT;
			const named = usage.models.slice(0, SERIES_LIMIT).map((entry) => entry.model);
			const series = usage.models.slice(0, SERIES_LIMIT).map((entry) => ({
				model: entry.model,
				cost: entry.cost
			}));
			if (folded) series.push({
				model: t("usage.other"),
				cost: usage.models.slice(SERIES_LIMIT).reduce((sum, entry) => sum + entry.cost, 0)
			});
			const { paths, peak } = stackPaths(usage.buckets.map((bucket) => {
				const column = series.map(() => 0);
				for (const entry of bucket.models) {
					const at = named.indexOf(entry.model);
					if (at >= 0) column[at] += entry.cost;
					else if (folded) column[column.length - 1] += entry.cost;
				}
				return column;
			}));
			if (paths.length === 0 || usage.tokens === 0 && peak === 0) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: NearTokenSection_module_css_default.hint,
				children: t("usage.empty")
			});
			const spent = usage.spent === "" ? "—" : usage.spent;
			const width = CHART_WIDTH / usage.buckets.length;
			const ticks = [
				1,
				2 / 3,
				1 / 3,
				0
			].map((part) => peak * part);
			const tickLabel = moneyScale(peak, usage.currency);
			const labels = axisIndexes(usage.buckets.length, AXIS_LABELS[usage.range]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
					className: NearTokenSection_module_css_default.heroMetrics,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.heroMetric,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
							className: NearTokenSection_module_css_default.metricLabel,
							children: t("usage.spent")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dd", {
							className: NearTokenSection_module_css_default.metricValue,
							children: [spent, usage.balance === "" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.tally,
								children: t("usage.balance", { balance: usage.balance })
							})]
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.heroMetric,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
							className: NearTokenSection_module_css_default.metricLabel,
							children: t("usage.tokens")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
							className: NearTokenSection_module_css_default.metricValue,
							children: formatTokens(usage.tokens)
						})]
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.plotPanel,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.plotRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: NearTokenSection_module_css_default.yScale,
							children: ticks.map((tick, step) => {
								const shift = step === 0 ? "none" : step === ticks.length - 1 ? "translateY(-100%)" : "translateY(-50%)";
								return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.yTick,
									style: {
										top: `${String(step / (ticks.length - 1) * 100)}%`,
										transform: shift
									},
									children: tickLabel(tick)
								}, String(step));
							})
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: NearTokenSection_module_css_default.plot,
							children: [
								[
									0,
									1,
									2
								].map((step) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.gridLine,
									style: { top: `${String(step / 3 * 100)}%` }
								}, String(step))),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: `${NearTokenSection_module_css_default.gridLine} ${NearTokenSection_module_css_default.gridBase}` }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
									className: NearTokenSection_module_css_default.chart,
									viewBox: `0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`,
									preserveAspectRatio: "none",
									role: "img",
									"aria-label": t("usage.title"),
									children: [paths.map((path, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
										className: SERIES_TONES[index],
										d: path
									}, String(index))), usage.buckets.map((bucket, index) => {
										const totals = bucketTotals(bucket.models);
										return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
											className: NearTokenSection_module_css_default.hit,
											x: String(index * width),
											y: "0",
											width: String(width),
											height: String(CHART_HEIGHT),
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("title", { children: t("usage.bucketTitle", {
												time: bucketLabel(bucket.timestamp, usage.range),
												money: money(totals.cost, usage.currency),
												tokens: formatTokens(totals.tokens)
											}) })
										}, String(bucket.timestamp));
									})]
								})
							]
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.axisRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { "aria-hidden": "true" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: NearTokenSection_module_css_default.axis,
							children: labels.map((index, at) => {
								const bucket = usage.buckets[index];
								if (bucket === void 0) return null;
								const place = at === 0 ? { left: "0" } : at === labels.length - 1 ? { right: "0" } : {
									left: `${String((index + .5) / usage.buckets.length * 100)}%`,
									transform: "translateX(-50%)"
								};
								return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.axisLabel,
									style: place,
									children: bucketLabel(bucket.timestamp, usage.range)
								}, String(bucket.timestamp));
							})
						})]
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: NearTokenSection_module_css_default.legend,
					children: series.map((entry, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: NearTokenSection_module_css_default.legendItem,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: `${NearTokenSection_module_css_default.swatch} ${SERIES_TONES[index]}`,
								"aria-hidden": "true"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.legendName,
								children: entry.model
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.legendCost,
								children: `${usage.currency}${entry.cost.toFixed(2)}`
							})
						]
					}, String(index)))
				})
			] });
		}
		/**
		* Draw the stack as an area: one band per series, one vertex per bucket.
		*
		* A bucket's total is drawn at that bucket's own centre and the neighbours are
		* joined straight, so a band reads as a curve instead of a flight of steps. The
		* first and last buckets are carried out to the canvas edges, which leaves no
		* notch at either end; a window of one bucket collapses to a full-width
		* rectangle.
		* @param columns - per bucket, the money each series cost, in stack order.
		* @returns the closed area path per series, bottom band first, and the peak the
		*   whole drawing was scaled to.
		*/
		function stackPaths(columns) {
			const bands = columns[0]?.length ?? 0;
			const cumulative = columns.map((column) => {
				const sums = [];
				let sum = 0;
				for (const value of column) {
					sum += value;
					sums.push(sum);
				}
				return sums;
			});
			const peak = cumulative.reduce((max, sums) => Math.max(max, sums[sums.length - 1] ?? 0), 0);
			if (bands === 0 || columns.length === 0) return {
				paths: [],
				peak
			};
			const columnWidth = CHART_WIDTH / columns.length;
			/** Where each bucket's vertex sits: its own centre, edges are added below. */
			const centres = columns.map((_, index) => ((index + .5) * columnWidth).toFixed(2));
			/**
			* One cumulative amount on the drawing grid. A window that billed nothing
			* still draws — flat on the base line — rather than claiming the axis is
			* broken.
			*/
			const scale = peak === 0 ? 1 : peak;
			const y = (value) => (CHART_HEIGHT - value / scale * CHART_HEIGHT).toFixed(2);
			/** The band's own level at one bucket; the bottom band sits on zero. */
			const level = (bucket, band) => y(band === 0 ? 0 : cumulative[bucket]?.[band - 1] ?? 0);
			const paths = [];
			for (let band = 0; band < bands; band += 1) {
				const top = [
					`0.00,${y(cumulative[0]?.[band] ?? 0)}`,
					...centres.map((x, bucket) => `${x},${y(cumulative[bucket]?.[band] ?? 0)}`),
					`${CHART_WIDTH.toFixed(2)},${y(cumulative[cumulative.length - 1]?.[band] ?? 0)}`
				];
				const bottom = [
					`${CHART_WIDTH.toFixed(2)},${level(cumulative.length - 1, band)}`,
					...centres.map((x, bucket) => `${x},${level(bucket, band)}`).reverse(),
					`0.00,${level(0, band)}`
				];
				paths.push(`M${top.join(" L")} L${bottom.join(" L")} Z`);
			}
			return {
				paths,
				peak
			};
		}
		/**
		* Pick the buckets to label: an even stride from the first bucket, the last
		* bucket closing the run.
		*
		* The stride rounds up, so a day of hourly buckets lands on whole hours
		* (00:00 / 06:00 / 12:00 / 18:00 / 23:00) instead of drifting off the rhythm.
		* @param count - how many buckets the window has.
		* @param wanted - how many labels the window's axis asks for.
		* @returns the bucket indexes to label, ascending.
		*/
		function axisIndexes(count, wanted) {
			if (count <= wanted) return Array.from({ length: count }, (_, index) => index);
			const last = count - 1;
			const step = Math.max(1, Math.ceil(last / (wanted - 1)));
			const picked = [];
			for (let index = 0; index < last; index += step) picked.push(index);
			picked.push(last);
			return picked.filter((index, at) => at === 0 || index !== picked[at - 1]);
		}
		/**
		* Format one bucket's start for the axis and for its hover hint.
		*
		* The window decides how much of the moment the label has to carry: a day needs
		* only the hour, a week needs the date as well, a month only the date.
		* @param timestamp - bucket start, epoch seconds.
		* @param range - the window this bucket belongs to.
		* @returns `HH:00`, `MM-DD HH:00`, or `MM-DD`.
		*/
		function bucketLabel(timestamp, range) {
			const at = /* @__PURE__ */ new Date(timestamp * 1e3);
			const pad = (value) => String(value).padStart(2, "0");
			const clock = `${pad(at.getHours())}:00`;
			const day = `${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
			if (range === "day") return clock;
			return range === "week" ? `${day} ${clock}` : day;
		}
		/**
		* Format a token count for the overview: millions and thousands as one decimal
		* suffix, anything smaller verbatim.
		* @param tokens - the count to render.
		* @returns the short form.
		*/
		function formatTokens(tokens) {
			if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(2)}M`;
			if (tokens >= 1e3) return `${(tokens / 1e3).toFixed(1)}k`;
			return String(tokens);
		}
		/**
		* Sum one bucket's per-model rows.
		* @param models - the bucket's rows, one per model billed in it.
		* @returns the bucket's money and tokens.
		*/
		function bucketTotals(models) {
			let cost = 0;
			let tokens = 0;
			for (const entry of models) {
				cost += entry.cost;
				tokens += entry.tokens;
			}
			return {
				cost,
				tokens
			};
		}
		/**
		* Format one money figure for the plot's scale: thousands as `k`, a whole
		* figure from ten up, two decimals below that.
		* @param value - the amount, in the site's display currency.
		* @param currency - that currency's symbol, as the window carries it.
		* @returns the compact label.
		*/
		function money(value, currency) {
			if (value >= 1e3) return `${currency}${(value / 1e3).toFixed(1)}k`;
			if (value >= 10) return `${currency}${value.toFixed(0)}`;
			return `${currency}${value.toFixed(2)}`;
		}
		/**
		* Build the plot's money scale: one precision for every mark of one axis,
		* decided by the peak.
		*
		* Thousands fold into `k`; a zero stays a plain zero, so the base line never
		* reads `0.0k`.
		* @param peak - the largest amount the window drew.
		* @param currency - the symbol the window carries.
		* @returns the formatter for that axis's marks.
		*/
		function moneyScale(peak, currency) {
			if (peak >= 1e3) return (value) => value === 0 ? `${currency}0` : `${currency}${(value / 1e3).toFixed(1)}k`;
			if (peak >= 10) return (value) => `${currency}${value.toFixed(0)}`;
			return (value) => `${currency}${value.toFixed(2)}`;
		}
		/**
		* The model whitelist block: which of the site's models the provider keeps in
		* the model picker, edited through the same-origin models carrier.
		*
		* An empty stored list means "no whitelist", so the boxes start all checked —
		* that is what the picker currently shows. Saving an empty list is refused
		* here, because it would read as the same "no whitelist" state; "Show all"
		* (which saves exactly that) is the explicit way back to the whole catalog.
		* @param props - the injected route carrier and translate.
		* @returns the whitelist block.
		*/
		function ModelWhitelist({ api, t }) {
			const [state, setState] = (0, react.useState)(void 0);
			const [selected, setSelected] = (0, react.useState)(/* @__PURE__ */ new Set());
			const [query, setQuery] = (0, react.useState)("");
			const [saving, setSaving] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const [saved, setSaved] = (0, react.useState)(false);
			/** Why the last edit could not be applied; cleared by the next one. */
			const [notice, setNotice] = (0, react.useState)(void 0);
			/** Whether the list itself is showing; the card opens collapsed. */
			const [open, setOpen] = (0, react.useState)(false);
			/** The queued save, while a burst of clicks is still settling. */
			const pending = (0, react.useRef)(void 0);
			/** The stored per-model meta overrides, mirrored from the host answer. */
			const [meta, setMeta] = (0, react.useState)({});
			/** The model whose meta editor is open; one editor at a time. */
			const [editing, setEditing] = (0, react.useState)(void 0);
			/** The editor's draft: strings for the numeric fields, boxes for the modalities. */
			const [draft, setDraft] = (0, react.useState)({
				contextWindow: "",
				maxTokens: "",
				text: true,
				image: false
			});
			const [tip, setTip] = (0, react.useState)(void 0);
			/** Publish one host answer: the boxes show the stored list, or all when none is stored. */
			const adopt = (0, react.useCallback)((next) => {
				setState(next);
				setSelected(new Set(next.enabled.length === 0 ? next.models.map((entry) => entry.model) : next.enabled));
				setMeta(next.meta);
			}, []);
			const load = (0, react.useCallback)(async () => {
				try {
					adopt(await api.models());
				} catch (failure) {
					setError(t("whitelist.failed", { message: messageOf(failure) }));
				}
			}, [
				adopt,
				api,
				t
			]);
			(0, react.useEffect)(() => {
				load();
			}, [load]);
			const models = state?.models ?? [];
			const needle = query.trim().toLowerCase();
			const visible = needle === "" ? models : models.filter((entry) => entry.model.toLowerCase().includes(needle));
			/** Cancel the pending save, if one is queued. */
			const cancelPending = (0, react.useCallback)(() => {
				if (pending.current === void 0) return;
				window.clearTimeout(pending.current);
				pending.current = void 0;
			}, []);
			(0, react.useEffect)(() => cancelPending, [cancelPending]);
			/**
			* Apply an edit to the boxes and queue one save.
			*
			* The list is stored as it is edited — there is no Save button to forget —
			* so the delay only coalesces a burst of clicks into one profile write.
			*/
			const edit = (next) => {
				setSaved(false);
				setNotice(void 0);
				setSelected(next);
				cancelPending();
				const enabled = models.filter((entry) => next.has(entry.model)).map((entry) => entry.model);
				pending.current = window.setTimeout(() => {
					pending.current = void 0;
					persist(enabled);
				}, AUTOSAVE_DELAY_MS);
			};
			const toggle = (model) => {
				const next = new Set(selected);
				if (next.has(model)) next.delete(model);
				else next.add(model);
				if (next.size === 0) {
					setNotice(t("whitelist.keepOne"));
					return;
				}
				edit(next);
			};
			/** Show one row's groups just below it, above it when there is no room. */
			const showTip = (entry, anchor) => {
				const rect = anchor.getBoundingClientRect();
				const height = Math.min(240, 34 + entry.groups.length * 20);
				const below = rect.bottom + 6;
				setTip({
					entry,
					top: below + height > window.innerHeight ? Math.max(12, rect.top - height - 6) : below,
					left: Math.max(12, Math.min(rect.left + 24, window.innerWidth - 292))
				});
			};
			const checkVisible = () => {
				edit(/* @__PURE__ */ new Set([...selected, ...visible.map((entry) => entry.model)]));
			};
			/**
			* Empty the boxes the filter is showing.
			*
			* An emptied selection cannot be saved as such: an empty stored list means
			* "no whitelist", i.e. show every model, which is the opposite of the click.
			* So the boxes empty at once and the saved list is left alone; the next check
			* box saves the set the user actually wants, and "Show all" is the way back.
			*/
			const uncheckVisible = () => {
				const hidden = new Set(visible.map((entry) => entry.model));
				const next = new Set([...selected].filter((model) => !hidden.has(model)));
				if (next.size > 0) {
					edit(next);
					return;
				}
				cancelPending();
				setSaved(false);
				setSelected(next);
				setNotice(t("whitelist.cleared"));
			};
			/**
			* Write one list to the Host, which re-declares the provider route so the
			* model picker refetches without a page reload.
			* @param enabled - the model names to keep visible; empty restores everything.
			*/
			const persist = (0, react.useCallback)(async (enabled) => {
				setSaving(true);
				setError(void 0);
				try {
					await api.saveModels(enabled);
					setSaved(true);
				} catch (failure) {
					setError(t("whitelist.failed", { message: messageOf(failure) }));
				} finally {
					setSaving(false);
				}
			}, [api, t]);
			/** Restore the whole catalog: nothing hidden, nothing stored. */
			const showEverything = () => {
				cancelPending();
				setSelected(new Set(models.map((entry) => entry.model)));
				persist([]);
			};
			/**
			* Open one model's meta editor, seeded from its stored override.
			* @param entry - the model row the editor belongs to.
			*/
			const openEditor = (entry) => {
				const stored = meta[entry.model];
				setEditing(entry.model);
				setNotice(void 0);
				setDraft({
					contextWindow: stored?.contextWindow === void 0 ? "" : String(stored.contextWindow),
					maxTokens: stored?.maxTokens === void 0 ? "" : String(stored.maxTokens),
					text: stored?.input === void 0 ? true : stored.input.includes("text"),
					image: stored?.input === void 0 ? false : stored.input.includes("image")
				});
			};
			/**
			* Write one model's override away, or remove it.
			*
			* The numeric fields stay unoverridden when left blank; the modality boxes
			* always state their whole set, because a box cannot tell "left alone" from
			* "chosen".
			* @param model - the bare model name.
			* @param facts - the override to store, or undefined to remove the entry.
			*/
			const persistMeta = (model, facts) => {
				const next = { ...meta };
				if (facts === void 0) delete next[model];
				else next[model] = facts;
				const enabled = models.filter((entry) => selected.has(entry.model)).map((entry) => entry.model);
				setSaving(true);
				setError(void 0);
				(async () => {
					try {
						await api.saveModels(enabled, next);
						setMeta(next);
						setEditing(void 0);
						setSaved(true);
					} catch (failure) {
						setError(t("whitelist.failed", { message: messageOf(failure) }));
					} finally {
						setSaving(false);
					}
				})();
			};
			/** Validate the draft and write it; a refusal explains itself inline. */
			const saveEditor = (entry) => {
				const contextWindow = draft.contextWindow.trim();
				const maxTokens = draft.maxTokens.trim();
				const context = contextWindow === "" ? void 0 : Number(contextWindow);
				const output = maxTokens === "" ? void 0 : Number(maxTokens);
				if (context !== void 0 && (!Number.isSafeInteger(context) || context <= 0) || output !== void 0 && (!Number.isSafeInteger(output) || output <= 0)) {
					setNotice(t("meta.badNumber"));
					return;
				}
				if (!draft.text && !draft.image) {
					setNotice(t("meta.needModality"));
					return;
				}
				const input = [...draft.text ? ["text"] : [], ...draft.image ? ["image"] : []];
				persistMeta(entry.model, {
					...context === void 0 ? {} : { contextWindow: context },
					...output === void 0 ? {} : { maxTokens: output },
					input
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: NearTokenSection_module_css_default.card,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: NearTokenSection_module_css_default.cardToggle,
					"aria-expanded": open,
					"aria-label": t(open ? "card.collapse" : "card.expand"),
					onClick: () => {
						setOpen((current) => !current);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.cardTitle,
							children: t("whitelist.title")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: NearTokenSection_module_css_default.count,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countTotal,
									children: t("whitelist.count", { total: String(models.length) })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countDot,
									"aria-hidden": "true"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countPicked,
									children: t("whitelist.picked", { selected: String(selected.size) })
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronDownOutlineRegular, {
							className: open ? `${NearTokenSection_module_css_default.chevron} ${NearTokenSection_module_css_default.chevronOpen}` : NearTokenSection_module_css_default.chevron,
							size: 14
						})
					]
				}), !open ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.cardBody,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: NearTokenSection_module_css_default.intro,
							children: t("whitelist.intro")
						}),
						state === void 0 ? error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: NearTokenSection_module_css_default.hint,
							children: t("whitelist.loading")
						}) : null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: NearTokenSection_module_css_default.form,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
									icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSearchOutlineRegular, { size: 14 }),
									className: NearTokenSection_module_css_default.searchInput,
									type: "search",
									value: query,
									placeholder: t("whitelist.search"),
									"aria-label": t("whitelist.search"),
									onChange: (event) => {
										setQuery(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.toolbar,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											variant: "outline",
											size: "sm",
											disabled: saving || visible.length === 0,
											onClick: checkVisible,
											children: t("whitelist.selectAll")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											variant: "outline",
											size: "sm",
											disabled: saving || visible.length === 0,
											onClick: uncheckVisible,
											children: t("whitelist.clear")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											variant: "outline",
											size: "sm",
											disabled: saving,
											onClick: showEverything,
											children: t("whitelist.reset")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: saved && !saving ? NearTokenSection_module_css_default.savedText : NearTokenSection_module_css_default.autosave,
											"aria-live": "polite",
											children: saving ? t("whitelist.saving") : saved ? t("whitelist.autoSaved") : ""
										})
									]
								}),
								models.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: NearTokenSection_module_css_default.hint,
									children: t("whitelist.empty")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.list,
									onScroll: () => {
										setTip(void 0);
									},
									children: [visible.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: NearTokenSection_module_css_default.hint,
										children: t("whitelist.noMatch")
									}) : visible.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.modelRow,
										onMouseEnter: (event) => {
											showTip(entry, event.currentTarget);
										},
										onMouseLeave: () => {
											setTip(void 0);
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
												className: NearTokenSection_module_css_default.rowCheck,
												label: entry.model,
												checked: selected.has(entry.model),
												onChange: () => {
													toggle(entry.model);
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: NearTokenSection_module_css_default.rowMeta,
												children: [entry.groups.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("whitelist.groupsCount", { count: String(entry.groups.length) }) }), entry.minRatio === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.rowRatio,
													children: t("whitelist.minRatio")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RatioChip, { ratio: String(entry.minRatio) + "x" })] })]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: meta[entry.model] === void 0 ? NearTokenSection_module_css_default.metaBtn : `${NearTokenSection_module_css_default.metaBtn} ${NearTokenSection_module_css_default.metaBtnOn}`,
												onClick: () => {
													if (editing === entry.model) setEditing(void 0);
													else openEditor(entry);
												},
												children: meta[entry.model] === void 0 ? t("meta.edit") : t("meta.overridden")
											})
										]
									}), editing !== entry.model ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.metaEditor,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: NearTokenSection_module_css_default.metaHead,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.metaTitle,
													children: t("meta.editorTitle")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.metaIntro,
													children: t("meta.editorIntro")
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: NearTokenSection_module_css_default.metaField,
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaLabel,
														children: t("meta.contextWindow")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
														className: NearTokenSection_module_css_default.metaInput,
														type: "number",
														min: 1,
														step: 1,
														value: draft.contextWindow,
														placeholder: entry.contextWindow === void 0 ? t("meta.undeclared") : String(entry.contextWindow),
														onChange: (event) => {
															setDraft((current) => ({
																...current,
																contextWindow: event.target.value
															}));
														}
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaHint,
														children: entry.contextWindow === void 0 ? t("meta.undeclared") : t("meta.declaredContext", { value: String(entry.contextWindow) })
													})
												]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: NearTokenSection_module_css_default.metaField,
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaLabel,
														children: t("meta.maxTokens")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
														className: NearTokenSection_module_css_default.metaInput,
														type: "number",
														min: 1,
														step: 1,
														value: draft.maxTokens,
														placeholder: entry.maxTokens === void 0 ? t("meta.undeclared") : String(entry.maxTokens),
														onChange: (event) => {
															setDraft((current) => ({
																...current,
																maxTokens: event.target.value
															}));
														}
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaHint,
														children: entry.maxTokens === void 0 ? t("meta.undeclared") : t("meta.declaredMaxTokens", { value: String(entry.maxTokens) })
													})
												]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: NearTokenSection_module_css_default.metaField,
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaLabel,
														children: t("meta.input")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
														className: NearTokenSection_module_css_default.metaChecks,
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
															className: NearTokenSection_module_css_default.metaCheck,
															label: t("meta.inputText"),
															checked: draft.text,
															onChange: (checked) => {
																setDraft((current) => ({
																	...current,
																	text: checked
																}));
															}
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
															className: NearTokenSection_module_css_default.metaCheck,
															label: t("meta.inputImage"),
															checked: draft.image,
															onChange: (checked) => {
																setDraft((current) => ({
																	...current,
																	image: checked
																}));
															}
														})]
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaHint,
														children: entry.input === void 0 || entry.input.length === 0 ? t("meta.undeclared") : t("meta.declaredInput", { value: entry.input.join(" + ") })
													})
												]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: NearTokenSection_module_css_default.metaActions,
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
														variant: "primary",
														size: "sm",
														disabled: saving,
														onClick: () => {
															saveEditor(entry);
														},
														children: saving ? t("meta.saving") : t("meta.save")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
														variant: "outline",
														size: "sm",
														disabled: saving || meta[entry.model] === void 0,
														onClick: () => {
															persistMeta(entry.model, void 0);
														},
														children: t("meta.clear")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
														variant: "ghost",
														size: "sm",
														disabled: saving,
														onClick: () => {
															setEditing(void 0);
														},
														children: t("meta.cancel")
													})
												]
											})
										]
									})] }, entry.model)), tip === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: NearTokenSection_module_css_default.tip,
										style: {
											top: tip.top,
											left: tip.left
										},
										role: "tooltip",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: NearTokenSection_module_css_default.tipTitle,
											children: t("whitelist.groupsTitle")
										}), tip.entry.groups.map((group) => {
											const parsed = parseGroupLabel(group.group);
											return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: NearTokenSection_module_css_default.tipRow,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
													className: NearTokenSection_module_css_default.tipGroup,
													children: [parsed.badges.map((badge) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupTag, {
														text: badge.text,
														tone: badge.tone
													}, badge.text)), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.tipGroupName,
														children: parsed.label
													})]
												}), group.ratio === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RatioChip, { ratio: group.ratio })]
											}, group.group);
										})]
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: NearTokenSection_module_css_default.hint,
									children: t("whitelist.hint")
								}),
								notice === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: NearTokenSection_module_css_default.notice,
									children: notice
								})
							]
						}),
						error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: NearTokenSection_module_css_default.notice,
							children: error
						})
					]
				})]
			});
		}
		/**
		* The masking switch: what a request carries instead of the private values in it.
		*
		* The buckets save on the click that moves them — a switch is a preference, not a
		* form — while the two word lists wait for their own save, because a textarea
		* cannot half-save its lines.
		* @param props - the injected route carrier and translate.
		* @returns the masking card.
		*/
		function PrivacySettings({ api, t }) {
			const [state, setState] = (0, react.useState)(void 0);
			const [words, setWords] = (0, react.useState)("");
			const [allow, setAllow] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [saved, setSaved] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const [open, setOpen] = (0, react.useState)(false);
			const adopt = (0, react.useCallback)((next) => {
				setState(next);
				setWords(next.words.join("\n"));
				setAllow(next.allow.join("\n"));
			}, []);
			(0, react.useEffect)(() => {
				let live = true;
				api.privacy(void 0).then((next) => {
					if (live) adopt(next);
				}, () => {});
				return () => {
					live = false;
				};
			}, [adopt, api]);
			/** Write one patch and publish the Host's answer into the controls. */
			const save = async (patch, notifySaved = false) => {
				setBusy(true);
				setError(void 0);
				if (notifySaved) setSaved(false);
				try {
					await api.savePrivacy(patch);
					adopt(await api.privacy(void 0));
					if (notifySaved) setSaved(true);
				} catch (failure) {
					setError(t("privacy.failed", { message: messageOf(failure) }));
				} finally {
					setBusy(false);
				}
			};
			/** The buckets, in the order a request walks them. */
			const buckets = [
				{
					key: "secrets",
					on: state?.secrets === true,
					label: t("privacy.secrets")
				},
				{
					key: "personal",
					on: state?.personal === true,
					label: t("privacy.personal")
				},
				{
					key: "paths",
					on: state?.paths === true,
					label: t("privacy.paths")
				}
			];
			const dirty = state !== void 0 && (words !== state.words.join("\n") || allow !== state.allow.join("\n"));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: NearTokenSection_module_css_default.card,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.cardHeadRow,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: NearTokenSection_module_css_default.cardToggle,
							"aria-expanded": open,
							onClick: () => {
								setOpen((current) => !current);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.cardTitle,
								children: t("privacy.title")
							}), state !== void 0 && state.total > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: NearTokenSection_module_css_default.count,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("privacy.counts", { count: String(state.total) }) })
							}) : null]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: state?.enabled === true,
							disabled: busy || state === void 0,
							label: t("privacy.enabled"),
							onChange: (next) => {
								save({ enabled: next });
							}
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: NearTokenSection_module_css_default.chevronBtn,
							"aria-expanded": open,
							"aria-label": t(open ? "card.collapse" : "card.expand"),
							onClick: () => {
								setOpen((current) => !current);
							},
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronDownOutlineRegular, {
								className: open ? `${NearTokenSection_module_css_default.chevron} ${NearTokenSection_module_css_default.chevronOpen}` : NearTokenSection_module_css_default.chevron,
								size: 14
							})
						})
					]
				}), !open ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.cardBody,
					children: [state === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t("whitelist.loading")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.form,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: NearTokenSection_module_css_default.settingList,
								children: buckets.map((bucket) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: bucket.label
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
										checked: bucket.on,
										disabled: busy || !state.enabled,
										label: bucket.label,
										onChange: (next) => {
											save({ [bucket.key]: next });
										}
									})]
								}, bucket.key))
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.wordGrid,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.wordField,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										className: NearTokenSection_module_css_default.label,
										htmlFor: "neartoken-privacy-words",
										children: t("privacy.words")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
										id: "neartoken-privacy-words",
										className: NearTokenSection_module_css_default.textarea,
										rows: 3,
										value: words,
										placeholder: t("privacy.wordsPlaceholder"),
										onChange: (event) => {
											setWords(event.target.value);
											setSaved(false);
										}
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.wordField,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										className: NearTokenSection_module_css_default.label,
										htmlFor: "neartoken-privacy-allow",
										children: t("privacy.allow")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
										id: "neartoken-privacy-allow",
										className: NearTokenSection_module_css_default.textarea,
										rows: 3,
										value: allow,
										placeholder: t("privacy.allowPlaceholder"),
										onChange: (event) => {
											setAllow(event.target.value);
											setSaved(false);
										}
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.actions,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "primary",
									size: "sm",
									disabled: busy || !dirty,
									onClick: () => {
										save({
											words: linesOf(words),
											allow: linesOf(allow)
										}, true);
									},
									children: t("link.save")
								}), saved && !dirty ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.savedText,
									children: t("privacy.saved")
								}) : null]
							})
						]
					}), error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						children: error
					})]
				})]
			});
		}
		/**
		* The non-empty lines of one word list.
		* @param text - what the reader typed.
		* @returns the trimmed, non-empty entries.
		*/
		function linesOf(text) {
			return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
		}
		/**
		* The image-generation card: the `generate_image` tool's switch and, per picture
		* model, the group its requests route through.
		*
		* Unlike the whitelist this block saves on a button, not on every click: the two
		* members describe one setting, and a group choice made before the model is
		* checked would otherwise be written as nothing.
		* @param props - the injected route carrier and translate.
		* @returns the image-generation block.
		*/
		function ImageGeneration({ api, t }) {
			const [state, setState] = (0, react.useState)(void 0);
			const [enabled, setEnabled] = (0, react.useState)(false);
			const [selection, setSelection] = (0, react.useState)({});
			const [busy, setBusy] = (0, react.useState)(false);
			const [dirty, setDirty] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const [saved, setSaved] = (0, react.useState)(false);
			/** Whether the controls are showing; the card opens collapsed. */
			const [open, setOpen] = (0, react.useState)(false);
			/** Publish one host answer into the controls. */
			const adopt = (0, react.useCallback)((next) => {
				setState(next);
				setEnabled(next.enabled);
				setSelection({ ...next.selection });
				setDirty(false);
			}, []);
			const load = (0, react.useCallback)(async () => {
				try {
					adopt(await api.images());
				} catch (failure) {
					setError(t("images.failed", { message: messageOf(failure) }));
				}
			}, [
				adopt,
				api,
				t
			]);
			(0, react.useEffect)(() => {
				load();
			}, [load]);
			const models = state?.models ?? [];
			const enabledCount = Object.keys(selection).length;
			/** Check or uncheck one model; the first group of a newly checked model is its route. */
			const toggle = (model, groups) => {
				setSaved(false);
				setDirty(true);
				setSelection((current) => {
					if (current[model] !== void 0) {
						const next = { ...current };
						delete next[model];
						return next;
					}
					const first = groups[0]?.group;
					return first === void 0 ? current : {
						...current,
						[model]: first
					};
				});
			};
			const chooseGroup = (model, group) => {
				setSaved(false);
				setDirty(true);
				setSelection((current) => ({
					...current,
					[model]: group
				}));
			};
			const save = async () => {
				setBusy(true);
				setError(void 0);
				setSaved(false);
				try {
					await api.saveImages({
						enabled,
						models: selection
					});
					setSaved(true);
					setDirty(false);
				} catch (failure) {
					setError(t("images.failed", { message: messageOf(failure) }));
				} finally {
					setBusy(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: NearTokenSection_module_css_default.card,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: NearTokenSection_module_css_default.cardToggle,
					"aria-expanded": open,
					"aria-label": t(open ? "card.collapse" : "card.expand"),
					onClick: () => {
						setOpen((current) => !current);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: NearTokenSection_module_css_default.cardTitle,
							children: t("images.title")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: NearTokenSection_module_css_default.count,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countTotal,
									children: t("images.count", { total: String(models.length) })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countDot,
									"aria-hidden": "true"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countPicked,
									children: t("images.picked", { selected: String(enabledCount) })
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronDownOutlineRegular, {
							className: open ? `${NearTokenSection_module_css_default.chevron} ${NearTokenSection_module_css_default.chevronOpen}` : NearTokenSection_module_css_default.chevron,
							size: 14
						})
					]
				}), !open ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.cardBody,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.intro,
						children: t("images.intro")
					}), state === void 0 ? error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: t("images.loading")
					}) : null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.form,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.settingRow,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.settingLabel,
									children: t("images.enable")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
									checked: enabled,
									label: t("images.enable"),
									onChange: (next) => {
										setSaved(false);
										setDirty(true);
										setEnabled(next);
									}
								})]
							}),
							models.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: NearTokenSection_module_css_default.hint,
								children: t("images.empty")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: NearTokenSection_module_css_default.list,
								children: models.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.imageRow,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
											className: NearTokenSection_module_css_default.rowCheck,
											label: entry.model,
											checked: selection[entry.model] !== void 0,
											onChange: () => {
												toggle(entry.model, entry.groups);
											}
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
											className: NearTokenSection_module_css_default.selectInput,
											"aria-label": t("images.groupAria", { model: entry.model }),
											disabled: selection[entry.model] === void 0,
											value: selection[entry.model] ?? entry.groups[0]?.group ?? "",
											onChange: (event) => {
												chooseGroup(entry.model, event.target.value);
											},
											children: entry.groups.map((group) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
												value: group.group,
												children: [group.group, group.ratio === void 0 ? "" : ` · ${group.ratio}`]
											}, group.group))
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
											tone: "neutral",
											children: t(entry.channel === "images" ? "images.channel.images" : entry.channel === "genai" ? "images.channel.genai" : "images.channel.chat")
										})
									]
								}, entry.model))
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: NearTokenSection_module_css_default.toolbar,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "primary",
									size: "sm",
									disabled: busy || !dirty,
									onClick: () => {
										save();
									},
									children: busy ? t("images.saving") : t("images.save")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: saved && !dirty ? NearTokenSection_module_css_default.savedText : NearTokenSection_module_css_default.autosave,
									"aria-live": "polite",
									children: dirty ? t("images.dirty") : saved ? t("images.saved") : ""
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: NearTokenSection_module_css_default.hint,
								children: t("images.hint")
							}),
							error === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: NearTokenSection_module_css_default.notice,
								children: error
							})
						]
					})]
				})]
			});
		}
		/**
		* Render one thrown value as the message the page shows.
		* @param error - whatever the call threw.
		* @returns the error's message, or its text.
		*/
		function messageOf(error) {
			return error instanceof Error ? error.message : String(error);
		}
		/**
		* The top-up block: pick an amount, start an Epay order, and let the Host hand
		* the site's checkout page to the user's own browser.
		*
		* The site only starts orders for a key its device flow minted. When this key is
		* not one, the block offers the reconnect path instead of a payment button — the
		* only fix the user can act on.
		* @param props - the injected route carrier and the reconnect callback.
		* @returns the block, or nothing when the site sells no top-ups.
		*/
		function TopupPanel({ api, t, busy: authBusy, onReauthorize }) {
			const [offer, setOffer] = (0, react.useState)(void 0);
			const [needsReauthorize, setNeedsReauthorize] = (0, react.useState)(false);
			const [picked, setPicked] = (0, react.useState)(void 0);
			const [typed, setTyped] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [notice, setNotice] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				let live = true;
				(async () => {
					try {
						const answer = await api.topupInfo();
						if (!live) return;
						setOffer(answer);
						setNeedsReauthorize(false);
					} catch (failure) {
						if (!live) return;
						if (failure instanceof NearTokenTopupRefusal && failure.code === "not-dsh") setNeedsReauthorize(true);
					}
				})();
				return () => {
					live = false;
				};
			}, [api]);
			const trimmed = typed.trim();
			const amount = picked ?? (trimmed === "" ? void 0 : Number(trimmed));
			const refusal = amount === void 0 || offer === void 0 ? void 0 : computeAmountError(amount, offer.minTopup);
			const pay = () => {
				if (offer === void 0 || amount === void 0 || refusal !== void 0) return;
				const method = offer.methods[0];
				if (method === void 0) return;
				(async () => {
					setBusy(true);
					setNotice(void 0);
					try {
						await api.startTopup(amount, method.type);
						setNotice(t("topup.opened"));
					} catch (failure) {
						if (failure instanceof NearTokenTopupRefusal && failure.code === "not-dsh") setNeedsReauthorize(true);
						else setNotice(failure instanceof Error ? failure.message : t("topup.failed"));
					} finally {
						setBusy(false);
					}
				})();
			};
			if (needsReauthorize) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: NearTokenSection_module_css_default.topup,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: NearTokenSection_module_css_default.divider }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: NearTokenSection_module_css_default.actions,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: NearTokenSection_module_css_default.hint,
						children: t("topup.reauthHint")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary",
						size: "sm",
						disabled: authBusy,
						onClick: onReauthorize,
						children: authBusy ? t("account.connecting") : t("topup.reauth")
					})]
				})]
			});
			if (offer === void 0 || !offer.enabled) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: NearTokenSection_module_css_default.topup,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: NearTokenSection_module_css_default.divider }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: NearTokenSection_module_css_default.label,
						children: t("topup.label")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: NearTokenSection_module_css_default.topupChips,
						children: offer.amountOptions.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							"aria-pressed": picked === option,
							className: picked === option ? `${NearTokenSection_module_css_default.topupChip} ${NearTokenSection_module_css_default.topupChipActive}` : NearTokenSection_module_css_default.topupChip,
							onClick: () => {
								setPicked(option);
								setTyped("");
							},
							children: String(option)
						}, option))
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: NearTokenSection_module_css_default.topupBar,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
							type: "text",
							inputMode: "numeric",
							className: NearTokenSection_module_css_default.topupInput,
							value: typed,
							placeholder: t("topup.customPlaceholder", { min: String(offer.minTopup) }),
							onChange: (event) => {
								setTyped(event.target.value);
								setPicked(void 0);
							}
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "primary",
							size: "sm",
							disabled: busy || amount === void 0 || refusal !== void 0,
							onClick: pay,
							children: busy ? t("topup.paying") : t("topup.pay")
						})]
					}),
					refusal === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.notice,
						children: refusal
					}),
					notice === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: NearTokenSection_module_css_default.hint,
						children: notice
					})
				]
			});
		}
		//#endregion
		//#region src/client/locales.ts
		/**
		* `modelGroups` namespace dictionaries. Copy mirrors the built-in model seat so
		* the two readings of the same control stay identical; only the group keys are
		* new.
		*/
		/** Dictionary namespace owned by this plugin. */
		const NS = "modelGroups";
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			"provider.account": "DeepSeek 账号",
			"trigger.fallback": "请选择模型",
			"trigger.loading": "正在加载模型…",
			"trigger.selectAria": "请选择模型",
			"trigger.aria": "选择模型，当前 {model}",
			"trigger.ariaEffort": "选择模型，当前 {model}，推理等级 {effort}",
			"menu.aria": "模型、分组与推理等级",
			"menu.model": "模型",
			"menu.group": "分组",
			"menu.serviceTier": "服务等级",
			"menu.effort": "推理等级",
			"link.label": "长连接端点",
			"link.origin": "请求端点",
			"link.failed": "端点切换失败：{message}",
			"link.seatSwitch": "模型菜单显示“使用自定义端点”开关",
			"link.custom": "自定义",
			"link.customPlaceholder": "自定义端点地址，如 https://api.example.com",
			"link.customEmpty": "请先填写自定义端点地址",
			"link.save": "保存",
			"custom.label": "使用自定义端点",
			"custom.failed": "自定义端点切换失败：{message}",
			"guard.label": "防降智",
			"guard.failed": "防降智切换失败：{message}",
			"privacy.title": "隐私替换",
			"privacy.enabled": "发送前替换私密内容",
			"privacy.secrets": "密钥、令牌、密码",
			"privacy.personal": "邮箱、手机号、卡号、内网地址",
			"privacy.paths": "主目录用户名",
			"privacy.words": "自己的词表",
			"privacy.wordsPlaceholder": "每行一个：人名、主机名、项目代号",
			"privacy.allow": "放行名单",
			"privacy.allowPlaceholder": "每行一个：这些值原样发出",
			"privacy.counts": "累计已遮蔽 {count} 处",
			"privacy.on": "已开启",
			"privacy.off": "未开启",
			"privacy.kind.PRIVATE_KEY": "私钥",
			"privacy.kind.API_KEY": "密钥",
			"privacy.kind.EMAIL": "邮箱",
			"privacy.kind.PHONE": "手机",
			"privacy.kind.CARD": "卡号",
			"privacy.kind.IP": "内网",
			"privacy.kind.PATH": "路径",
			"privacy.kind.WORD": "词表",
			"privacy.kind.other": "敏感内容",
			"privacy.reveal": "显示原文",
			"privacy.copy": "复制原文",
			"privacy.hide": "隐藏原文",
			"privacy.saved": "已保存",
			"privacy.failed": "隐私设置保存失败：{message}",
			"team.label": "智能体团队协作",
			"team.failed": "团队协作切换失败：{message}",
			"effort.providerDefault": "Default",
			"status.loading": "正在刷新模型列表…",
			"error.action": "模型操作失败：{message}",
			"error.sessionInUse": "当前会话已被占用，可能是其他正在运行的 DSH 导致的（如其他 dsh web、桌面端），请退出其他正在运行的 DSH 后重试。",
			"action.reload": "重新加载",
			"warning.groupLoad": "{name} 加载失败：{message}",
			"search.placeholder": "搜索模型…",
			"search.clear": "清除搜索",
			"search.empty": "没有匹配的模型。",
			"empty.models": "暂无可用模型",
			"empty.groups": "当前模型没有其它分组。",
			"group.loading": "正在读取分组…",
			"group.failed": "分组操作失败：{message}",
			"empty.serviceTiers": "当前模型没有服务等级。",
			"serviceTier.loading": "正在读取服务等级…",
			"serviceTier.failed": "服务等级操作失败：{message}",
			"serviceTier.default": "默认",
			"serviceTier.fast": "Fast",
			"serviceTier.ultrafast": "UltraFast",
			"empty.efforts": "当前模型未提供推理等级。",
			"account.nav": "NearToken",
			"account.title": "NearToken 账号",
			"account.site": "站点",
			"account.connect": "连接 NearToken",
			"account.connecting": "正在发起…",
			"account.waiting": "已发起授权，请在浏览器中确认。",
			"account.userCode": "确认码",
			"account.openBrowser": "打开浏览器确认",
			"account.manualLink": "打不开浏览器时，手动打开下面的地址：",
			"account.copyLink": "复制链接",
			"account.copied": "已复制",
			"account.copyFailed": "复制失败，请手动选中上面的链接复制。",
			"account.openFailed": "未能打开浏览器（{message}）；请复制下面的地址，在自己的浏览器里访问。",
			"account.expiresIn": "本次确认 {minutes} 分钟内有效",
			"account.cancel": "取消",
			"account.cancelling": "正在取消…",
			"account.connected": "已接入",
			"account.disconnected": "未连接",
			"account.group": "用户分组",
			"account.balance": "剩余额度",
			"account.used": "已用额度",
			"account.vouchers": "代金券",
			"account.vouchersEmpty": "你还没有代金券，你可以通过{link}获得免费代金券",
			"account.vouchersInvite": "邀请计划",
			"account.refresh": "刷新余额",
			"account.refreshing": "正在刷新…",
			"account.token": "API 令牌",
			"account.signOut": "断开连接",
			"account.signingOut": "正在断开…",
			"account.loading": "正在读取连接状态…",
			"account.failed": "操作失败：{message}",
			"whitelist.title": "模型白名单",
			"whitelist.intro": "勾选要出现在 DSH 模型选择器里的模型；未勾选的不会出现。白名单写在插件配置里，重启后依然生效。",
			"whitelist.loading": "正在读取模型清单…",
			"whitelist.failed": "模型白名单操作失败：{message}",
			"whitelist.search": "搜索模型…",
			"whitelist.noMatch": "没有匹配的模型。",
			"whitelist.empty": "站点没有返回任何模型。",
			"whitelist.count": "{total} 个模型",
			"whitelist.picked": "已选 {selected}",
			"card.expand": "展开",
			"card.collapse": "收起",
			"whitelist.groupsCount": "{count} 个分组",
			"whitelist.minRatio": "最低",
			"whitelist.groupsTitle": "可用分组",
			"whitelist.selectAll": "全选",
			"whitelist.clear": "清空",
			"whitelist.reset": "全部显示",
			"whitelist.saving": "正在保存…",
			"whitelist.autoSaved": "已自动保存，模型选择器已刷新",
			"whitelist.hint": "勾选即自动保存；没勾选的不会出现在模型选择器里。「全部显示」会清空白名单。",
			"whitelist.keepOne": "至少要保留一个模型；想放开全部请点「全部显示」。",
			"whitelist.cleared": "已清空勾选；勾选要显示的模型后会立即保存。",
			"meta.edit": "覆盖",
			"meta.overridden": "已覆盖",
			"meta.editorTitle": "元信息覆盖",
			"meta.editorIntro": "填了的字段会盖过站点声明；留空的字段沿用站点声明或默认值。",
			"meta.contextWindow": "上下文（tokens）",
			"meta.maxTokens": "最大输出（tokens）",
			"meta.input": "输入类型",
			"meta.inputText": "文本",
			"meta.inputImage": "图像",
			"meta.declaredContext": "站点声明 {value}",
			"meta.declaredMaxTokens": "站点声明 {value}",
			"meta.declaredInput": "站点声明 {value}",
			"meta.undeclared": "站点未声明",
			"meta.save": "保存",
			"meta.clear": "清除覆盖",
			"meta.cancel": "取消",
			"meta.saving": "正在保存…",
			"meta.saved": "已保存，模型选择器已刷新",
			"meta.badNumber": "上下文与最大输出必须是正整数。",
			"meta.needModality": "输入类型至少勾选一项。",
			"images.title": "图像生成",
			"images.intro": "开启后模型可以调用 generate_image 工具生图。勾选要用的生图模型，并为每个模型指定走哪个分组（决定计费与可用性）。",
			"images.enable": "启用 generate_image 工具",
			"images.channel.images": "images 接口",
			"images.channel.genai": "gemini 接口",
			"images.channel.chat": "chat 接口",
			"images.save": "保存",
			"images.saving": "正在保存…",
			"images.saved": "已保存，工具已按新设置生效",
			"images.dirty": "有未保存的改动",
			"images.hint": "生图一次约 20-60 秒；不勾选的模型模型看不到也调不到。改完记得点保存。",
			"images.failed": "图像生成设置失败：{message}",
			"images.empty": "站点没有返回任何生图模型。",
			"images.loading": "正在读取生图模型…",
			"images.count": "{total} 个生图模型",
			"images.picked": "已启用 {selected}",
			"images.groupAria": "{model} 使用的分组",
			"topup.label": "在线充值",
			"topup.customPlaceholder": "自定义金额（≥ {min}）",
			"topup.pay": "去支付",
			"topup.paying": "正在下单…",
			"topup.opened": "已在浏览器中打开支付页，完成后余额会自动刷新",
			"topup.failed": "支付页打开失败",
			"topup.reauthHint": "当前密钥不是 DSH 授权签发的，请重新连接",
			"topup.reauth": "重新连接",
			"usage.title": "数据概览",
			"usage.range.day": "日",
			"usage.range.week": "周",
			"usage.range.month": "月",
			"usage.spent": "消耗",
			"usage.tokens": "Token",
			"usage.balance": "（余额 {balance}）",
			"usage.other": "其他",
			"usage.bucketTitle": "{time} · {money} · {tokens} tokens",
			"usage.loading": "正在读取用量…",
			"usage.unsupported": "站点未提供用量统计。",
			"usage.unreachable": "暂时无法从站点读取用量。",
			"usage.failed": "用量读取失败：{message}",
			"usage.empty": "这段时间没有用量。"
		};
		/** English dictionary, checked complete against the zh key set. */
		const en = {
			"provider.account": "DeepSeek Account",
			"trigger.fallback": "Select model",
			"trigger.loading": "Loading models…",
			"trigger.selectAria": "Select model",
			"trigger.aria": "Select model, current {model}",
			"trigger.ariaEffort": "Select model, current {model}, reasoning effort {effort}",
			"menu.aria": "Model, group, and reasoning effort",
			"menu.model": "Model",
			"menu.group": "Group",
			"menu.serviceTier": "Service tier",
			"menu.effort": "Effort",
			"link.label": "Long-lived endpoint",
			"link.origin": "Request endpoint",
			"link.failed": "Could not switch the endpoint: {message}",
			"link.seatSwitch": "Offer the custom-endpoint switch in the model menu",
			"link.custom": "Custom",
			"link.customPlaceholder": "Custom endpoint, e.g. https://api.example.com",
			"link.customEmpty": "Fill in the custom endpoint address first",
			"link.save": "Save",
			"custom.label": "Use custom endpoint",
			"custom.failed": "Could not switch the custom endpoint: {message}",
			"guard.label": "Anti-degrade",
			"guard.failed": "Could not switch anti-degrade: {message}",
			"privacy.title": "Masking",
			"privacy.enabled": "Mask private content before sending",
			"privacy.secrets": "Keys, tokens, passwords",
			"privacy.personal": "Emails, phone and card numbers, private addresses",
			"privacy.paths": "User name in a home directory",
			"privacy.words": "Your own words",
			"privacy.wordsPlaceholder": "One per line: names, hosts, codenames",
			"privacy.allow": "Allow list",
			"privacy.allowPlaceholder": "One per line: these go as written",
			"privacy.counts": "Masked so far: {count}",
			"privacy.on": "On",
			"privacy.off": "Off",
			"privacy.kind.PRIVATE_KEY": "Private key",
			"privacy.kind.API_KEY": "Key",
			"privacy.kind.EMAIL": "Email",
			"privacy.kind.PHONE": "Phone",
			"privacy.kind.CARD": "Card",
			"privacy.kind.IP": "Intranet",
			"privacy.kind.PATH": "Path",
			"privacy.kind.WORD": "Word",
			"privacy.kind.other": "Sensitive",
			"privacy.reveal": "Show the value",
			"privacy.copy": "Copy the value",
			"privacy.hide": "Hide the value",
			"privacy.saved": "Saved",
			"privacy.failed": "Could not save masking settings: {message}",
			"team.label": "Agent teamwork",
			"team.failed": "Could not switch Agent teamwork: {message}",
			"effort.providerDefault": "Default",
			"status.loading": "Refreshing model list…",
			"error.action": "Model operation failed: {message}",
			"error.sessionInUse": "This session is already in use, possibly by another running DSH instance (such as dsh web or the desktop app). Quit other running DSH instances and try again.",
			"action.reload": "Reload",
			"warning.groupLoad": "{name} failed to load: {message}",
			"search.placeholder": "Search models…",
			"search.clear": "Clear search",
			"search.empty": "No matching models.",
			"empty.models": "No models available.",
			"empty.groups": "This model offers no other group.",
			"group.loading": "Reading groups…",
			"group.failed": "Group operation failed: {message}",
			"empty.serviceTiers": "This model has no service tier.",
			"serviceTier.loading": "Reading the service tier…",
			"serviceTier.failed": "Service tier operation failed: {message}",
			"serviceTier.default": "Default",
			"serviceTier.fast": "Fast",
			"serviceTier.ultrafast": "UltraFast",
			"empty.efforts": "This model provides no reasoning effort levels.",
			"account.nav": "NearToken",
			"account.title": "NearToken account",
			"account.site": "Site",
			"account.connect": "Connect NearToken",
			"account.connecting": "Starting…",
			"account.waiting": "Authorization started. Confirm it in your browser.",
			"account.userCode": "Code",
			"account.openBrowser": "Open browser to confirm",
			"account.manualLink": "If the browser does not open, open this address yourself:",
			"account.copyLink": "Copy link",
			"account.copied": "Copied",
			"account.copyFailed": "Could not copy; select the link above and copy it yourself.",
			"account.openFailed": "Could not open your browser ({message}); copy the address below and open it yourself.",
			"account.expiresIn": "This confirmation is valid for {minutes} minutes",
			"account.cancel": "Cancel",
			"account.cancelling": "Cancelling…",
			"account.connected": "Connected",
			"account.disconnected": "Not connected",
			"account.group": "Group",
			"account.balance": "Balance",
			"account.used": "Used",
			"account.vouchers": "Vouchers",
			"account.vouchersEmpty": "You have no vouchers yet. Get free vouchers through the {link}.",
			"account.vouchersInvite": "referral program",
			"account.refresh": "Refresh balance",
			"account.refreshing": "Refreshing…",
			"account.token": "API token",
			"account.signOut": "Disconnect",
			"account.signingOut": "Disconnecting…",
			"account.loading": "Reading connection state…",
			"account.failed": "Failed: {message}",
			"whitelist.title": "Model whitelist",
			"whitelist.intro": "Check the models that should appear in the DSH model picker; unchecked models stay hidden. The list is stored in the plugin configuration and survives a restart.",
			"whitelist.loading": "Reading the model list…",
			"whitelist.failed": "Model whitelist failed: {message}",
			"whitelist.search": "Search models…",
			"whitelist.noMatch": "No matching models.",
			"whitelist.empty": "The site returned no models.",
			"whitelist.count": "{total} models",
			"whitelist.picked": "{selected} selected",
			"card.expand": "Expand",
			"card.collapse": "Collapse",
			"whitelist.groupsCount": "{count} groups",
			"whitelist.minRatio": "from",
			"whitelist.groupsTitle": "Available groups",
			"whitelist.selectAll": "Check all",
			"whitelist.clear": "Clear",
			"whitelist.reset": "Show all",
			"whitelist.saving": "Saving…",
			"whitelist.autoSaved": "Saved; the model picker has been refreshed",
			"whitelist.hint": "Every change saves itself; unchecked models stay out of the picker. \"Show all\" clears the whitelist.",
			"whitelist.keepOne": "Keep at least one model; use \"Show all\" to offer everything again.",
			"whitelist.cleared": "Boxes cleared; checking a model saves the list you want.",
			"meta.edit": "Override",
			"meta.overridden": "Overridden",
			"meta.editorTitle": "Meta overrides",
			"meta.editorIntro": "A filled field overrides the site's declaration; an empty one falls back to the site or the default.",
			"meta.contextWindow": "Context (tokens)",
			"meta.maxTokens": "Max output (tokens)",
			"meta.input": "Input types",
			"meta.inputText": "Text",
			"meta.inputImage": "Image",
			"meta.declaredContext": "site declares {value}",
			"meta.declaredMaxTokens": "site declares {value}",
			"meta.declaredInput": "site declares {value}",
			"meta.undeclared": "not declared by the site",
			"meta.save": "Save",
			"meta.clear": "Clear override",
			"meta.cancel": "Cancel",
			"meta.saving": "Saving…",
			"meta.saved": "Saved; the model picker has been refreshed",
			"meta.badNumber": "Context and max output must be positive integers.",
			"meta.needModality": "Keep at least one input type checked.",
			"images.title": "Image generation",
			"images.intro": "Once on, the model can call the generate_image tool. Check the picture models you want and pick the group each one bills to.",
			"images.enable": "Enable the generate_image tool",
			"images.channel.images": "images endpoint",
			"images.channel.genai": "gemini endpoint",
			"images.channel.chat": "chat endpoint",
			"images.save": "Save",
			"images.saving": "Saving…",
			"images.saved": "Saved; the tool now runs with these settings",
			"images.dirty": "Unsaved changes",
			"images.hint": "One picture takes 20-60 seconds; an unchecked model is invisible to the model and cannot be called. Remember to save.",
			"images.failed": "Image generation settings failed: {message}",
			"images.empty": "The site returned no picture models.",
			"images.loading": "Reading the picture models…",
			"images.count": "{total} picture models",
			"images.picked": "{selected} enabled",
			"images.groupAria": "Group used by {model}",
			"topup.label": "Top up",
			"topup.customPlaceholder": "Custom (≥ {min})",
			"topup.pay": "Pay",
			"topup.paying": "Starting…",
			"topup.opened": "Checkout opened in your browser; balance refreshes once paid",
			"topup.failed": "Could not open checkout page",
			"topup.reauthHint": "This key was not issued by DSH authorization; reconnect to top up",
			"topup.reauth": "Reconnect",
			"usage.title": "Usage",
			"usage.range.day": "Day",
			"usage.range.week": "Week",
			"usage.range.month": "Month",
			"usage.spent": "Spent",
			"usage.tokens": "Tokens",
			"usage.balance": "(balance {balance})",
			"usage.other": "Other",
			"usage.bucketTitle": "{time} · {money} · {tokens} tokens",
			"usage.loading": "Reading usage…",
			"usage.unsupported": "The site does not report usage.",
			"usage.unreachable": "Usage cannot be read from the site right now.",
			"usage.failed": "Could not read usage: {message}",
			"usage.empty": "No usage in this window."
		};
		//#endregion
		//#region src/client/index.ts
		const inject = [
			"slots",
			"locale",
			"uiConversation"
		];
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "ui-neartoken-provider: dictionaries");
			const api = createNearTokenApi();
			const t = ctx.locale.bind(NS);
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "neartoken",
				order: -5,
				label: () => t("account.nav"),
				locale: NS,
				inject: () => ({
					api,
					t
				})
			}, NearTokenSection));
			ctx.uiConversation.userText.register(createRedactedRule(() => MARK_OPTIONS));
			api.privacy(void 0).catch(() => void 0);
			ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
				name: "conversation.user.text.node",
				key: "redacted",
				priority: 90,
				locale: NS
			}, RedactedText));
			ctx.inject(["slots", "modelDirectories"], (scope) => {
				scope.slots.inject("conversation.input.model", () => {
					const release = scope.slots.register({
						name: "conversation.input.model",
						priority: -100,
						locale: NS,
						inject: (sessionId) => ({
							api,
							directory: scope.modelDirectories.directoryFor(sessionId)
						})
					}, NearTokenPicker);
					dsh_unified_model.config.composer({ enable: false });
					return () => {
						release();
						dsh_unified_model.config.composer({ enable: true });
					};
				});
			});
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map