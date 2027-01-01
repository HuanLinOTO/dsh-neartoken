window.__ModuleLoader__.load({
	id: "dsh-neartoken",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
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
		* When the endpoint is unavailable, or cannot be reached, it answers
		* `available: false` with the reason — the page then says so in one line
		* instead of drawing an empty chart that would read as "no usage".
		*/
		const USAGE_PATH = "/neartoken/usage";
		/** The valid Spotlight thinking-effort values in ascending order. */
		const SPOTLIGHT_THINKING_LEVELS = [
			"low",
			"med",
			"high",
			"max"
		];
		/** Settings-page and trace routes for Spotlight. */
		const SPOTLIGHT_PATH = "/neartoken/spotlight";
		const SPOTLIGHT_PROBE_PATH = "/neartoken/spotlight/probe";
		const SPOTLIGHT_TRACE_PATH = "/neartoken/spotlight/trace";
		/** Per-session billing ledger read by the composer dock control. */
		const BILLING_PATH = "/neartoken/billing";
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
		const spotlightListeners = /* @__PURE__ */ new Set();
		function notifySpotlight(state) {
			for (const listener of spotlightListeners) listener(state);
		}
		/** Subscribe to live Spotlight settings updates from `api.spotlight()` / `api.saveSpotlight()`. */
		function subscribeSpotlightState(listener) {
			spotlightListeners.add(listener);
			return () => {
				spotlightListeners.delete(listener);
			};
		}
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
				async spotlight() {
					const state = await jsonOf(await fetcher(SPOTLIGHT_PATH, { headers: { accept: "application/json" } }));
					notifySpotlight(state);
					return state;
				},
				async saveSpotlight(patch) {
					const state = await jsonOf(await fetcher(SPOTLIGHT_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(patch)
					}));
					notifySpotlight(state);
					return state;
				},
				async probeSpotlight(model, group) {
					return await jsonOf(await fetcher(SPOTLIGHT_PROBE_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({
							model,
							group
						})
					}));
				},
				async spotlightTrace(callId) {
					const response = await fetcher(`${SPOTLIGHT_TRACE_PATH}?callId=${encodeURIComponent(callId)}`, { headers: { accept: "application/json" } });
					if (response.status === 404) return void 0;
					return await jsonOf(response);
				},
				async spotlightRecentTraces(opts) {
					const params = new URLSearchParams();
					if (opts?.sessionId !== void 0 && opts.sessionId !== "") params.set("sessionId", opts.sessionId);
					if (opts?.version !== void 0) params.set("version", String(opts.version));
					if (opts?.afterSeq !== void 0 && opts.afterSeq > 0) params.set("afterSeq", String(opts.afterSeq));
					const qs = params.toString();
					return await jsonOf(await fetcher(`${SPOTLIGHT_TRACE_PATH}${qs === "" ? "" : `?${qs}`}`, { headers: { accept: "application/json" } }));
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
				},
				async billing(query) {
					return await jsonOf(await fetcher(BILLING_PATH, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(query)
					}));
				}
			};
		}
		//#endregion
		//#region \0dsh-css:src/client/privacy.module.css.mjs
		const css$7 = ".TaOfBW_badge{height:24px;font-family:var(--dsw-font-mono,ui-monospace, SFMono-Regular, Menlo, monospace);vertical-align:middle;cursor:pointer;user-select:none;color:var(--dsw-alias-label-secondary,#475569);background:var(--dsw-alias-button-elevated-fill,#ffffffdb);border:1px solid color-mix(in srgb, currentColor 14%, transparent);border-radius:6px;align-items:center;gap:5px;margin:0 2px;padding:0 6px 0 8px;font-size:12.5px;line-height:1;transition:background .16s cubic-bezier(.2,.8,.2,1),border-color .16s,box-shadow .16s;display:inline-flex;box-shadow:0 1px 1px #0f172a08}.TaOfBW_badge:hover{border-color:#2563eb59;box-shadow:0 1px 3px #2563eb14}.TaOfBW_badgeOn{white-space:normal;word-break:break-all;border-color:#d9770666;align-items:flex-start;height:auto;min-height:24px;padding:3px 6px 3px 8px;line-height:1.45;box-shadow:0 0 0 2px #f59e0b1a}.TaOfBW_kind{letter-spacing:0;opacity:.7;border-right:1px solid color-mix(in srgb, currentColor 18%, transparent);padding-right:5px;font-family:inherit;font-size:11px}.TaOfBW_prefix{color:var(--dsw-alias-label-primary,#1e293b);letter-spacing:-.01em;font-weight:500}.TaOfBW_dots{align-items:center;gap:2.5px;padding:0 2px;display:inline-flex}.TaOfBW_dots i{opacity:.45;background:currentColor;border-radius:50%;width:4px;height:4px;display:block}.TaOfBW_value{color:var(--dsw-alias-label-primary,#1e293b);font-weight:500}.TaOfBW_actions{flex-shrink:0;align-items:center;gap:2px;margin-left:2px;display:inline-flex}.TaOfBW_badgeOn .TaOfBW_actions{margin-top:2px}.TaOfBW_iconBtn{width:18px;height:18px;color:var(--dsw-alias-label-tertiary,#64748b);cursor:pointer;background:0 0;border:none;border-radius:4px;justify-content:center;align-items:center;padding:0;transition:background .12s,color .12s;display:inline-flex}.TaOfBW_iconBtn:hover{background:color-mix(in srgb, currentColor 10%, transparent);color:var(--dsw-alias-label-primary,#0f172a)}";
		const tagId$7 = "dsh-neartoken/privacy.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$7) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$7;
			tag.textContent = css$7;
			document.head.appendChild(tag);
		}
		var privacy_module_css_default = {
			"actions": "TaOfBW_actions",
			"badge": "TaOfBW_badge",
			"badgeOn": "TaOfBW_badgeOn",
			"prefix": "TaOfBW_prefix",
			"iconBtn": "TaOfBW_iconBtn",
			"kind": "TaOfBW_kind",
			"dots": "TaOfBW_dots",
			"value": "TaOfBW_value"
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
		const css$6 = ".FotuUq_tag{background:hsl(var(--tag-hue) 70% 45% / 12%);color:hsl(var(--tag-hue) 62% 36%);white-space:nowrap;border-radius:4px;flex:none;padding:0 5px;font-size:10px;font-weight:500;line-height:16px}body[data-ds-dark-theme] .FotuUq_tag{background:hsl(var(--tag-hue) 70% 60% / 18%);color:hsl(var(--tag-hue) 75% 76%)}.FotuUq_toneRose{--tag-hue:350}.FotuUq_toneEmerald{--tag-hue:160}.FotuUq_toneViolet{--tag-hue:258}.FotuUq_toneSky{--tag-hue:199}.FotuUq_toneAmber{--tag-hue:38}.FotuUq_toneCyan{--tag-hue:189}.FotuUq_toneFuchsia{--tag-hue:292}.FotuUq_toneIndigo{--tag-hue:239}.FotuUq_toneTeal{--tag-hue:173}.FotuUq_toneLime{--tag-hue:84}.FotuUq_toneOrange{--tag-hue:25}.FotuUq_tonePink{--tag-hue:330}.FotuUq_ratioChip{font-variant-numeric:tabular-nums;white-space:nowrap;border:1px solid #0000;border-radius:999px;flex:none;padding:0 6px;font-size:10px;line-height:15px}.FotuUq_ratioCheap{border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary,#1a7f37) 40%, transparent);color:var(--dsw-alias-state-success-primary,#1a7f37)}.FotuUq_ratioPricey{border-color:color-mix(in srgb, var(--dsw-alias-state-warn-label,#9a6700) 40%, transparent);color:var(--dsw-alias-state-warn-label,#9a6700)}.FotuUq_ratioBase{border-color:var(--dsw-alias-settings-card-stroke);color:var(--dsw-alias-label-tertiary)}";
		const tagId$6 = "dsh-neartoken/group-tags.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$6) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$6;
			tag.textContent = css$6;
			document.head.appendChild(tag);
		}
		var group_tags_module_css_default = {
			"toneTeal": "FotuUq_toneTeal",
			"ratioBase": "FotuUq_ratioBase",
			"toneAmber": "FotuUq_toneAmber",
			"toneSky": "FotuUq_toneSky",
			"toneCyan": "FotuUq_toneCyan",
			"tag": "FotuUq_tag",
			"toneRose": "FotuUq_toneRose",
			"ratioPricey": "FotuUq_ratioPricey",
			"tonePink": "FotuUq_tonePink",
			"ratioCheap": "FotuUq_ratioCheap",
			"ratioChip": "FotuUq_ratioChip",
			"toneOrange": "FotuUq_toneOrange",
			"toneEmerald": "FotuUq_toneEmerald",
			"toneViolet": "FotuUq_toneViolet",
			"toneIndigo": "FotuUq_toneIndigo",
			"toneFuchsia": "FotuUq_toneFuchsia",
			"toneLime": "FotuUq_toneLime"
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
		//#region \0dsh-css:src/client/ModelGroupSelect.module.css.mjs
		const css$5 = "._2pt-bW_root{min-width:0;position:relative}._2pt-bW_trigger{border-radius:var(--dsw-radius-sm);min-width:0;max-width:min(360px,45cqw);height:28px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;outline:none;align-items:center;gap:4px;padding:0 4px 0 8px;font-size:13px;font-weight:400;line-height:20px;display:flex}._2pt-bW_trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}._2pt-bW_trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}._2pt-bW_trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}._2pt-bW_triggerLabel{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}._2pt-bW_triggerEffort{text-overflow:ellipsis;white-space:nowrap;min-width:0;color:var(--dsw-alias-label-caption);flex-shrink:1000;overflow:hidden}._2pt-bW_triggerIcon{display:var(--dsh-composer-model-icon-display,none);flex:none}._2pt-bW_chevron{color:var(--dsw-alias-label-caption);flex:none}._2pt-bW_menu{z-index:1100;--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);width:max-content;min-width:min(240px,100vw - 32px);max-width:min(420px,100vw - 32px);max-height:min(360px,100vh - 96px);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);border:0;flex-direction:column;padding:4px;display:flex;position:fixed;overflow:hidden}._2pt-bW_status,._2pt-bW_empty{color:var(--dsw-alias-label-tertiary);padding:8px;font-size:12px;line-height:18px}._2pt-bW_error,._2pt-bW_warning{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:3px;padding:6px 7px;font-size:11px;line-height:16px;display:flex}._2pt-bW_warning{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-state-warn-label)}._2pt-bW_retry{color:inherit;font:inherit;cursor:pointer;background:0 0;border:none;flex:none;padding:0;font-weight:600}._2pt-bW_searchRow{flex-shrink:0;margin:2px 0 3px;position:relative}._2pt-bW_searchRow ._2pt-bW_search{border-radius:var(--dsw-radius-md);background:0 0;border:0 solid #0000;height:auto;padding:5px 7px;display:flex}._2pt-bW_searchRow ._2pt-bW_search input{padding:0;font-size:12px;line-height:normal}._2pt-bW_searchClear{width:24px;height:24px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;border-radius:50%;justify-content:center;align-items:center;padding:0;display:inline-flex;position:absolute;top:50%;right:4px;transform:translateY(-50%)}._2pt-bW_searchClear:hover,._2pt-bW_searchClear:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}._2pt-bW_groups{min-height:0;overflow-y:auto}._2pt-bW_option{box-sizing:border-box;border-radius:var(--dsw-radius-md);width:auto;min-width:100%;min-height:34px;color:inherit;text-align:left;cursor:pointer;background:0 0;border:none;outline:none;align-items:center;gap:6px;padding:5px 7px;display:flex}._2pt-bW_option:not(._2pt-bW_modelOption):hover:not(:disabled),._2pt-bW_option:focus-visible,._2pt-bW_optionActive:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}._2pt-bW_selected{background:0 0}._2pt-bW_option:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}._2pt-bW_optionCopy{flex-direction:column;flex:1;min-width:0;display:flex}._2pt-bW_modelName{color:inherit;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:400;line-height:18px;overflow:hidden}._2pt-bW_optionTrailing{flex:none;align-items:center;gap:6px;display:flex}._2pt-bW_variantCount{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);border-radius:999px;padding:0 5px;font-size:10px;line-height:16px}._2pt-bW_check{color:var(--dsw-alias-label-primary);flex:0 0 14px;place-items:center;display:grid}._2pt-bW_check svg{width:14px;height:14px}._2pt-bW_cell{box-sizing:border-box;border-radius:var(--dsw-radius-md);width:auto;min-width:100%;height:34px;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;background:0 0;border:none;outline:none;align-items:center;gap:6px;padding:0 8px;font-size:13px;line-height:20px;display:flex}._2pt-bW_cell:hover:not(:disabled),._2pt-bW_cell:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}._2pt-bW_cell:disabled{cursor:default}._2pt-bW_cellLabel{white-space:nowrap;flex:none}._2pt-bW_cellValue{text-align:right;min-width:0;color:var(--dsw-alias-label-tertiary);flex:auto;justify-content:flex-end;display:flex;overflow:hidden}._2pt-bW_cellChevron{width:12px;height:12px;color:var(--dsw-alias-menu-icon);flex:none}._2pt-bW_cellSwitch{box-sizing:border-box;width:auto;min-width:100%;height:34px;color:var(--dsw-alias-label-primary);align-items:center;gap:6px;padding:0 8px;font-size:13px;line-height:20px;display:flex}._2pt-bW_linkError{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);margin:0 0 3px;padding:6px 7px;font-size:11px;line-height:16px}._2pt-bW_groupInline{align-items:center;gap:4px;min-width:0;display:inline-flex;overflow:hidden}._2pt-bW_groupName{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._2pt-bW_groupOptionLabel{align-items:center;min-width:0;display:flex;overflow:hidden}._2pt-bW_toast{z-index:1100;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);max-width:320px;color:var(--dsw-alias-state-error-primary);padding:6px 10px;font-size:11px;line-height:16px;position:absolute;bottom:calc(100% + 6px);right:0}";
		const tagId$5 = "dsh-neartoken/ModelGroupSelect.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$5) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$5;
			tag.textContent = css$5;
			document.head.appendChild(tag);
		}
		var ModelGroupSelect_module_css_default = {
			"warning": "_2pt-bW_warning",
			"check": "_2pt-bW_check",
			"groups": "_2pt-bW_groups",
			"menu": "_2pt-bW_menu",
			"modelName": "_2pt-bW_modelName",
			"cellChevron": "_2pt-bW_cellChevron",
			"groupInline": "_2pt-bW_groupInline",
			"groupName": "_2pt-bW_groupName",
			"groupOptionLabel": "_2pt-bW_groupOptionLabel",
			"linkError": "_2pt-bW_linkError",
			"triggerIcon": "_2pt-bW_triggerIcon",
			"search": "_2pt-bW_search",
			"searchClear": "_2pt-bW_searchClear",
			"triggerLabel": "_2pt-bW_triggerLabel",
			"trigger": "_2pt-bW_trigger",
			"retry": "_2pt-bW_retry",
			"chevron": "_2pt-bW_chevron",
			"error": "_2pt-bW_error",
			"variantCount": "_2pt-bW_variantCount",
			"triggerEffort": "_2pt-bW_triggerEffort",
			"optionTrailing": "_2pt-bW_optionTrailing",
			"cellLabel": "_2pt-bW_cellLabel",
			"cellValue": "_2pt-bW_cellValue",
			"optionCopy": "_2pt-bW_optionCopy",
			"modelOption": "_2pt-bW_modelOption",
			"empty": "_2pt-bW_empty",
			"optionActive": "_2pt-bW_optionActive",
			"cell": "_2pt-bW_cell",
			"status": "_2pt-bW_status",
			"cellSwitch": "_2pt-bW_cellSwitch",
			"toast": "_2pt-bW_toast",
			"root": "_2pt-bW_root",
			"option": "_2pt-bW_option",
			"selected": "_2pt-bW_selected",
			"searchRow": "_2pt-bW_searchRow"
		};
		//#endregion
		//#region src/client/GroupLevel.tsx
		/**
		* The group level of the composer's model menu.
		*
		* The catalog lists a model once; which group that one row reaches is a
		* per-conversation routing choice kept by the Host (see
		* `host/session-preference.ts`). These two entries draw that choice INSIDE the
		* shipped menu rather than replacing it, through the two extension points
		* `ui-model-selection` declares: a root-menu row that opens a detail pane,
		* and the pane itself. Model search, the reasoning level, and every other
		* plugin's menu contribution keep working beside them.
		*
		* @module
		*/
		/** The keyed pane these entries open; it also marks the row's own `data-model-menu-pane`. */
		const GROUP_PANE_KEY = "neartoken-group";
		/** The keyed pane the service-tier row opens. */
		const SERVICE_TIER_PANE_KEY = "neartoken-service-tier";
		/**
		* Read one failed Host call as the text a status line shows.
		* @param failure - whatever the call rejected with.
		* @returns the message, or the rejection spelled out.
		*/
		function messageOf$1(failure) {
			return failure instanceof Error ? failure.message : String(failure);
		}
		/**
		* One group's inline rendering: badge capsules, its own name, and its ratio.
		* @param props - the group name the catalog publishes, plus the multiplier the
		* level states for it when the name does not spell one.
		* @returns the inline group value.
		*/
		function GroupInline({ group, ratio: stated }) {
			const { badges, label } = parseGroupLabel(group);
			const ratio = stated ?? ratioOfGroup(group);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: ModelGroupSelect_module_css_default.groupInline,
				children: [
					badges.map((badge) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupTag, {
						text: badge.text,
						tone: badge.tone
					}, badge.text)),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.groupName,
						children: label
					}),
					ratio === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RatioChip, { ratio })
				]
			});
		}
		/**
		* The ratio a group name states, when it states one in its own text.
		* @param group - a group name.
		* @returns the ratio caption, or undefined.
		*/
		function ratioOfGroup(group) {
			const match = /([\d.]+)x/.exec(group);
			return match === null ? void 0 : `${match[1] ?? ""}x`;
		}
		/**
		* The dictionary key that spells one service tier in the menu.
		* @param tier - the tier in use.
		* @returns the key this plugin's dictionaries answer.
		*/
		function tierKey(tier) {
			if (tier === "fast") return "serviceTier.fast";
			if (tier === "ultrafast") return "serviceTier.ultrafast";
			return "serviceTier.default";
		}
		/**
		* The conversation's selection, subscribed from the shared directory.
		* @param face - the level's own access to the directory.
		* @param sessionId - the conversation the entry renders for.
		* @returns the provider and model in use, or null while none is selected.
		*/
		function useCurrentSelection(face, sessionId) {
			const store = face.directory(sessionId);
			const state = (0, react.useSyncExternalStore)((fn) => store.subscribe(fn), () => store.getSnapshot());
			return state.current === null ? null : {
				provider: state.current.provider,
				model: state.current.model
			};
		}
		/**
		* The rows this plugin adds to the shipped model menu's root pane: the group
		* level, and the switches that describe this provider's endpoint.
		*
		* The group row states which of the model's groups the conversation routes
		* through and opens the pane below; it stays visible for a model with a single
		* group (disabled), because a reader looking for the level must not have to
		* guess whether it is missing or merely unambiguous.
		*
		* The three switches belong to this plugin's own provider and describe the
		* Host, so they are read once per menu open rather than carried in the catalog.
		* @param face - the level's own access to the Host.
		* @returns the entry component the slot registers.
		*/
		function makeGroupMenuEntry(face) {
			return function GroupMenuEntry({ locked, openPane, sessionId, t }) {
				const current = useCurrentSelection(face, sessionId);
				const [level, setLevel] = (0, react.useState)(null);
				const [link, setLink] = (0, react.useState)(null);
				const [guard, setGuard] = (0, react.useState)(null);
				/** The switch whose write is on the wire, so only it locks. */
				const [busy, setBusy] = (0, react.useState)(null);
				const [failure, setFailure] = (0, react.useState)(null);
				const [tier, setTier] = (0, react.useState)(null);
				const ownSeat = current !== null && isGroupedProvider(current.provider);
				const guardSeat = current !== null && isGemini4(current.model);
				const tierSeat = ownSeat && current !== null && isGptModel(current.model);
				(0, react.useEffect)(() => {
					if (current === null || !isGroupedProvider(current.provider)) {
						setLevel(null);
						return;
					}
					if (current.model.includes("::")) {
						face.adopt(sessionId, current.provider, current.model);
						return;
					}
					let live = true;
					face.read(sessionId, current.model).then((next) => {
						if (live) setLevel(next);
					}, (error) => {
						if (live) setFailure(t("group.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [
					sessionId,
					current?.provider,
					current?.model,
					t
				]);
				(0, react.useEffect)(() => {
					if (!ownSeat) {
						setLink(null);
						return;
					}
					let live = true;
					face.readLink().then((next) => {
						if (live) setLink(next);
					}, (error) => {
						if (live) setFailure(t("link.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [ownSeat, t]);
				(0, react.useEffect)(() => {
					if (!guardSeat) {
						setGuard(null);
						return;
					}
					let live = true;
					face.readGuard().then((next) => {
						if (live) setGuard(next.enabled);
					}, (error) => {
						if (live) setFailure(t("guard.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [guardSeat, t]);
				(0, react.useEffect)(() => {
					if (!tierSeat || current === null) {
						setTier(null);
						return;
					}
					let live = true;
					face.readTier(sessionId, current.model).then((next) => {
						if (live) setTier(next.tier);
					}, (error) => {
						if (live) setFailure(t("serviceTier.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [
					tierSeat,
					sessionId,
					current?.model,
					t
				]);
				/**
				* Send one switch write, keeping the control locked until it settles.
				* @param name - the control's id, so only its own row shows progress.
				* @param run - the write.
				*/
				const flip = (name, run) => {
					setBusy(name);
					setFailure(null);
					run().then(() => {
						setBusy(null);
					}, (error) => {
						setBusy(null);
						setFailure(t("group.failed", { message: messageOf$1(error) }));
					});
				};
				const groupRow = !ownSeat || level === null || level.groups.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					role: "menuitem",
					className: ModelGroupSelect_module_css_default.cell,
					"data-model-menu-pane": GROUP_PANE_KEY,
					disabled: locked || level.groups.length < 2,
					onClick: () => {
						openPane({
							key: GROUP_PANE_KEY,
							title: t("menu.group")
						});
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.cellLabel,
							children: t("menu.group")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.cellValue,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupInline, {
								group: level.group,
								ratio: level.ratios?.[level.group]
							})
						}),
						level.groups.length < 2 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { className: ModelGroupSelect_module_css_default.cellChevron })
					]
				});
				const tierRow = tierSeat && tier !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					role: "menuitem",
					className: ModelGroupSelect_module_css_default.cell,
					"data-model-menu-pane": SERVICE_TIER_PANE_KEY,
					disabled: locked,
					onClick: () => {
						openPane({
							key: SERVICE_TIER_PANE_KEY,
							title: t("menu.serviceTier")
						});
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.cellLabel,
							children: t("menu.serviceTier")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.cellValue,
							children: t(tierKey(tier))
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronRightOutlineRegular, { className: ModelGroupSelect_module_css_default.cellChevron })
					]
				}) : null;
				const directRow = ownSeat && link !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: ModelGroupSelect_module_css_default.cellSwitch,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellLabel,
						children: t("link.label")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellValue,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: link.direct,
							disabled: busy !== null || !ownSeat,
							label: t("link.label"),
							onChange: (next) => {
								flip("direct", async () => {
									await face.saveLink({ direct: next });
									setLink({
										...link,
										direct: next
									});
								});
							}
						})
					})]
				}) : null;
				const customRow = ownSeat && link !== null && link.customSwitch !== false ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: ModelGroupSelect_module_css_default.cellSwitch,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellLabel,
						children: t("custom.label")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellValue,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: link.custom,
							disabled: busy !== null,
							label: t("custom.label"),
							onChange: (next) => {
								flip("custom", async () => {
									await face.saveLink({ custom: next });
									setLink({
										...link,
										custom: next
									});
								});
							}
						})
					})]
				}) : null;
				const guardRow = guardSeat && guard !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: ModelGroupSelect_module_css_default.cellSwitch,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellLabel,
						children: t("guard.label")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelGroupSelect_module_css_default.cellValue,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							checked: guard,
							disabled: busy !== null,
							label: t("guard.label"),
							onChange: (next) => {
								flip("guard", async () => {
									await face.saveGuard(next);
									setGuard(next);
								});
							}
						})
					})]
				}) : null;
				if (groupRow === null && tierRow === null && directRow === null && customRow === null && guardRow === null && failure === null) return null;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					groupRow,
					tierRow,
					directRow,
					customRow,
					guardRow,
					failure === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: ModelGroupSelect_module_css_default.linkError,
						role: "status",
						children: failure
					})
				] });
			};
		}
		/**
		* The detail pane listing every group the model in use offers.
		*
		* A choice is a routing write, not a model selection: the model stays where it
		* is, so this pane never touches the session's stored selection and cannot
		* collide with a selection already on the wire.
		* @param face - the level's own access to the Host.
		* @returns the entry component the keyed pane slot registers.
		*/
		function makeGroupPane(face) {
			return function GroupPane({ locked, dismiss, reportFailure, sessionId, t }) {
				const current = useCurrentSelection(face, sessionId);
				const [level, setLevel] = (0, react.useState)(null);
				const [failure, setFailure] = (0, react.useState)(null);
				/** The group whose write is in flight, so its own row carries the marker. */
				const [pending, setPending] = (0, react.useState)(null);
				const id = (0, react.useId)();
				(0, react.useEffect)(() => {
					if (current === null || !isGroupedProvider(current.provider)) {
						setLevel(null);
						return;
					}
					if (current.model.includes("::")) {
						face.adopt(sessionId, current.provider, current.model);
						return;
					}
					let live = true;
					face.read(sessionId, current.model).then((next) => {
						if (live) setLevel(next);
					}, (error) => {
						if (live) setFailure(t("group.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [
					sessionId,
					current?.provider,
					current?.model,
					t
				]);
				if (current !== null && !isGroupedProvider(current.provider)) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: ModelGroupSelect_module_css_default.empty,
					children: t("empty.groups")
				});
				if (level === null) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: ModelGroupSelect_module_css_default.status,
					role: "status",
					children: failure ?? t("group.loading")
				});
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "group",
					"aria-label": t("menu.group"),
					"aria-busy": pending !== null,
					children: level.groups.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: ModelGroupSelect_module_css_default.empty,
						children: t("empty.groups")
					}) : level.groups.map((group) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						id: `${id}-${group}`,
						type: "button",
						role: "menuitemradio",
						"aria-checked": group === level.group,
						className: ModelGroupSelect_module_css_default.option + (group === level.group ? " " + ModelGroupSelect_module_css_default.selected : ""),
						disabled: locked || pending !== null,
						onClick: () => {
							setPending(group);
							setFailure(null);
							face.save(sessionId, level.model, group).then(() => {
								dismiss();
							}, (error) => {
								setPending(null);
								reportFailure(t("group.failed", { message: messageOf$1(error) }));
							});
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.optionCopy,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupInline, {
								group,
								ratio: level.ratios?.[group]
							})
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.check,
							children: pending === group ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }) : group === level.group ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCheckOutlineRegular, {}) : null
						})]
					}, group))
				});
			};
		}
		/**
		* The detail pane listing the service tiers one GPT model may ask for.
		*
		* A choice is a per-conversation routing fact like the group, not a model
		* selection: the model stays where it is, so this pane never touches the
		* session's stored selection.
		* @param face - the level's own access to the Host.
		* @returns the entry component the keyed pane slot registers.
		*/
		function makeServiceTierPane(face) {
			return function ServiceTierPane({ locked, dismiss, reportFailure, sessionId, t }) {
				const current = useCurrentSelection(face, sessionId);
				const [tier, setTier] = (0, react.useState)(null);
				const [failure, setFailure] = (0, react.useState)(null);
				/** The tier whose write is in flight, so its own row carries the marker. */
				const [pending, setPending] = (0, react.useState)(null);
				const id = (0, react.useId)();
				(0, react.useEffect)(() => {
					if (current === null || !isGptModel(current.model)) {
						setTier(null);
						return;
					}
					let live = true;
					face.readTier(sessionId, current.model).then((next) => {
						if (live) setTier(next.tier);
					}, (error) => {
						if (live) setFailure(t("serviceTier.failed", { message: messageOf$1(error) }));
					});
					return () => {
						live = false;
					};
				}, [
					sessionId,
					current?.model,
					t
				]);
				if (current !== null && !isGptModel(current.model)) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: ModelGroupSelect_module_css_default.empty,
					children: t("empty.serviceTiers")
				});
				if (tier === null) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: ModelGroupSelect_module_css_default.status,
					role: "status",
					children: failure ?? t("serviceTier.loading")
				});
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					role: "group",
					"aria-label": t("menu.serviceTier"),
					"aria-busy": pending !== null,
					children: SERVICE_TIERS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						id: `${id}-${option}`,
						type: "button",
						role: "menuitemradio",
						"aria-checked": option === tier,
						className: ModelGroupSelect_module_css_default.option + (option === tier ? " " + ModelGroupSelect_module_css_default.selected : ""),
						disabled: locked || pending !== null,
						onClick: () => {
							if (current === null) return;
							setPending(option);
							setFailure(null);
							face.saveTier(sessionId, current.model, option).then(() => {
								dismiss();
							}, (error) => {
								setPending(null);
								reportFailure(t("serviceTier.failed", { message: messageOf$1(error) }));
							});
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.optionCopy,
							children: t(tierKey(option))
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelGroupSelect_module_css_default.check,
							children: pending === option ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }) : option === tier ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCheckOutlineRegular, {}) : null
						})]
					}, option))
				});
			};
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
		//#region \0dsh-css:src/client/SharedPicker.module.css.mjs
		const css$4 = ".xbCIhW_row{justify-content:space-between;align-items:center;gap:12px;min-height:34px;padding:0 8px;font-size:13px;line-height:20px;display:flex}.xbCIhW_retry{border-radius:var(--dsw-radius-sm,6px);max-width:20rem;color:var(--dsw-alias-state-error-primary);font:inherit;text-align:left;overflow-wrap:anywhere;cursor:pointer;background:0 0;border:none;padding:4px 8px;font-size:12px;line-height:18px}.xbCIhW_retry:hover{background:var(--dsw-alias-interactive-bg-hover)}.xbCIhW_alert{max-width:20rem;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;padding:4px 8px;font-size:12px;line-height:18px}";
		const tagId$4 = "dsh-neartoken/SharedPicker.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$4) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$4;
			tag.textContent = css$4;
			document.head.appendChild(tag);
		}
		var SharedPicker_module_css_default = {
			"alert": "xbCIhW_alert",
			"retry": "xbCIhW_retry",
			"row": "xbCIhW_row"
		};
		//#endregion
		//#region src/client/ProviderOptions.tsx
		/**
		* The switches the shared picker's menu draws under the group row: service tier as
		* a second-level menu, then the endpoint and anti-degrade switches. The menu face
		* is handed in rather than imported, so this file carries no static dependency on
		* `dsh-unified-model` and the bundle loads without it.
		*
		* @module
		*/
		function ProviderOptions({ api, session, model, locked, menu, t }) {
			const ExtraMenu = menu;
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
					className: SharedPicker_module_css_default.row,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: label }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
						label,
						checked,
						disabled,
						onChange
					})]
				});
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				tier !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExtraMenu, {
					label: t("menu.serviceTier"),
					value: t(`serviceTier.${tier}`),
					disabled,
					children: SERVICE_TIERS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExtraMenu.Item, {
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
					className: SharedPicker_module_css_default.alert,
					children: failure
				})
			] });
		}
		//#endregion
		//#region src/client/billing-groups.ts
		/** Only reuse offers from the same directory snapshot, never across accounts. */
		function billingSnapshot(provider, entries) {
			const byModel = new Map(entries.map((entry) => [entry.model, entry.groups]));
			return {
				provider,
				byModel,
				incomplete: provider.models.some((model) => !byModel.get(model.id)?.length)
			};
		}
		/** A directory entry describes only the first offering, not a selectable group. */
		function withBillingGroups(providers, snapshot, unresolvedModel) {
			return providers.map((provider) => {
				if (!isGroupedProvider(provider.id)) return provider;
				if (snapshot?.provider !== provider) return {
					...provider,
					models: []
				};
				const models = provider.models.flatMap((model) => {
					if (model.id === unresolvedModel) return [];
					return snapshot.byModel.get(model.id)?.map((billingGroup) => ({
						...model,
						billingGroup
					})) ?? [];
				});
				return {
					...provider,
					models
				};
			});
		}
		//#endregion
		//#region src/client/NearTokenPicker.tsx
		/**
		* The group level of the composer's model menu, drawn with the shared picker.
		*
		* This is the half that needs `dsh-unified-model` mounted: its `ModelSelect` in
		* session mode reads the runtime that package's own Client plugin publishes, and
		* its `config.composer` is how the shared picker's own takeover is held off while
		* this one occupies the seat. `src/client/index.ts` resolves the module first and
		* only registers this component when the profile serves it; without it the same
		* group level is drawn through the shipped menu's extension points instead
		* (`GroupLevel.tsx`).
		*
		* @module
		*/
		/**
		* One conversation's model seat, keyed by session so a switch remounts it.
		* @param props - the seat's runtime props plus {@link PickerInjected}.
		* @returns the shared picker, wired to NearToken's own catalog and groups.
		*/
		function NearTokenPicker(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionPicker, { ...props }, props.sessionId);
		}
		function SessionPicker({ api, directory, locked, sessionId, shared, t }) {
			const { ModelSelect } = shared;
			const { store } = directory;
			const state = (0, react.useSyncExternalStore)(store.subscribe, store.getSnapshot);
			const { groups, current } = state;
			const [billing, setBilling] = (0, react.useState)();
			const [active, setActive] = (0, react.useState)();
			const generation = (0, react.useRef)(0);
			const [catalogError, setCatalogError] = (0, react.useState)();
			const [groupError, setGroupError] = (0, react.useState)();
			const [revision, setRevision] = (0, react.useState)(0);
			const provider = groups.find((group) => isGroupedProvider(group.id));
			const model = current && isGroupedProvider(current.provider) ? current.model : void 0;
			(0, react.useEffect)(() => {
				setCatalogError(void 0);
				if (!provider) {
					setBilling(void 0);
					return;
				}
				let live = true;
				api.models().then((result) => {
					if (live) setBilling(billingSnapshot(provider, result.models));
				}, (error) => {
					if (live) setCatalogError(String(error));
				});
				return () => {
					live = false;
				};
			}, [
				api,
				provider,
				revision
			]);
			(0, react.useEffect)(() => {
				setActive(void 0);
				setGroupError(void 0);
				if (!provider || !model) return;
				let live = true;
				const read = generation.current;
				const route = decodeRoute(model);
				async function readGroup() {
					if (route.group && route.model) {
						await api.saveGroup({
							session: sessionId,
							model: route.model,
							group: route.group,
							remember: false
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
					if (live && read === generation.current) setGroupError(String(error));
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
				revision
			]);
			const snapshot = billing?.provider === provider ? billing : void 0;
			const group = model && active?.model === model ? active.group : void 0;
			const unresolved = !!model && !!provider && active?.model !== model;
			const loading = !!provider && !snapshot && !catalogError || unresolved && !groupError;
			const error = catalogError ?? groupError;
			const missing = snapshot?.incomplete || model && snapshot && !unresolved && !snapshot.byModel.get(model)?.some((entry) => entry.group === group);
			const failure = error ? t("group.failed", { message: error }) : missing ? t("group.incomplete") : null;
			const catalog = (0, react.useMemo)(() => ({
				groups: withBillingGroups(groups, snapshot, group ? void 0 : model),
				failures: state.failures
			}), [
				groups,
				snapshot,
				state.failures,
				group,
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
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelSelect, {
				session: sessionId,
				catalog,
				value: current && group ? {
					...current,
					group
				} : current,
				showGroup: !model || !!group,
				loading,
				renderTag: (tag, providerId) => isGroupedProvider(providerId) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupTag, { ...badgeOf(tag.text) }) : void 0,
				disabled: locked,
				error: failure,
				onReload: retry,
				onChange: saveGroup,
				extra: [
					loading && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						role: "status",
						className: SharedPicker_module_css_default.row,
						children: t("group.loading")
					}, "loading"),
					failure && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						role: "menuitem",
						onClick: retry,
						className: SharedPicker_module_css_default.retry,
						children: [
							failure,
							" · ",
							t("action.reload")
						]
					}, "retry"),
					model && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProviderOptions, {
						api,
						session: sessionId,
						model,
						t,
						locked: locked || !!state.pending,
						menu: shared.ExtraMenu
					}, model)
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
			"group.incomplete": "NearToken 分组目录不完整，请重新加载。",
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
			"meta.inputAudio": "音频",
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
			"spotlight.title": "Spotlight 聚焦提取工具",
			"spotlight.on": "已开启",
			"spotlight.off": "未开启",
			"spotlight.intro": "开启后挂载 spotlight 工具并注入系统提示词，让模型带着明确查询语句主动从大文件、溢出日志或长文本中抽取关键行，不再盲目拦截工具输出。",
			"spotlight.loading": "正在读取 Spotlight 设置…",
			"spotlight.enable": "启用 spotlight 工具",
			"spotlight.showVisualization": "在右侧栏显示可视化",
			"spotlight.recent": "最近打分记录",
			"spotlight.recentEmpty": "暂无打分记录",
			"spotlight.model": "模型",
			"spotlight.group": "计费分组",
			"spotlight.groupAuto": "自动（首个可用分组）",
			"spotlight.thinking": "思考强度",
			"spotlight.budgetChars": "默认返回字符预算",
			"spotlight.minChars": "触发字符数（0 = 自动）",
			"spotlight.save": "保存",
			"spotlight.saving": "正在保存…",
			"spotlight.saved": "已保存",
			"spotlight.probe": "测试连接",
			"spotlight.probing": "测试中…",
			"spotlight.probeOk": "可用（HTTP {status}）",
			"spotlight.probeFail": "不可用（HTTP {status}）：{message}",
			"spotlight.failed": "Spotlight 操作失败：{message}",
			"spotlight.viewAll": "全部行",
			"spotlight.viewKept": "仅采用",
			"spotlight.summary": "保留 {kept} / {total} 行 · 省 {saved}%",
			"spotlight.sidebarTitle": "Spotlight",
			"spotlight.sidebarDesc": "实时查看每次工具调用经过 Spotlight 的逐行分数与采用行",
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
			"usage.empty": "这段时间没有用量。",
			"bill.title": "会话消费",
			"bill.cost": "本次",
			"bill.balance": "余额",
			"bill.pending": "结算中…",
			"bill.missing": "待同步",
			"bill.loading": "正在读取消费记录…",
			"bill.empty": "当前会话暂无消费记录。",
			"bill.count": "共 {count} 笔",
			"bill.settled": "已结算 {settled}/{count} 笔",
			"bill.turn": "第 {turn} 轮",
			"bill.other": "其他调用",
			"bill.since": "记录始于 {time}"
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
			"group.incomplete": "The NearToken group catalog is incomplete. Please reload.",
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
			"meta.inputAudio": "Audio",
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
			"spotlight.title": "Spotlight extraction tool",
			"spotlight.on": "On",
			"spotlight.off": "Off",
			"spotlight.intro": "Mounts the `spotlight` tool with system-prompt guidance so the model queries large files, spilled logs, or long text with an explicit question instead of passively trimming every tool result.",
			"spotlight.loading": "Loading Spotlight settings…",
			"spotlight.enable": "Enable the spotlight tool",
			"spotlight.showVisualization": "Show Right-Sidebar visualization",
			"spotlight.recent": "Recent scored results",
			"spotlight.recentEmpty": "No scored results yet",
			"spotlight.model": "Model",
			"spotlight.group": "Billing group",
			"spotlight.groupAuto": "Auto (first available group)",
			"spotlight.thinking": "Effort",
			"spotlight.budgetChars": "Default excerpt budget (chars)",
			"spotlight.minChars": "Trigger chars (0 = auto)",
			"spotlight.save": "Save",
			"spotlight.saving": "Saving…",
			"spotlight.saved": "Saved",
			"spotlight.probe": "Test connection",
			"spotlight.probing": "Testing…",
			"spotlight.probeOk": "Available (HTTP {status})",
			"spotlight.probeFail": "Unavailable (HTTP {status}): {message}",
			"spotlight.failed": "Spotlight error: {message}",
			"spotlight.viewAll": "All",
			"spotlight.viewKept": "Kept",
			"spotlight.summary": "Kept {kept} / {total} lines · saved {saved}%",
			"spotlight.sidebarTitle": "Spotlight",
			"spotlight.sidebarDesc": "Inspect per-line Spotlight scores and adopted lines for each tool call",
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
			"usage.empty": "No usage in this window.",
			"bill.title": "Session spend",
			"bill.cost": "Last",
			"bill.balance": "Balance",
			"bill.pending": "Settling…",
			"bill.missing": "Unsettled",
			"bill.loading": "Reading session spend…",
			"bill.empty": "No recorded requests in this session yet.",
			"bill.count": "{count} calls",
			"bill.settled": "{settled}/{count} settled",
			"bill.turn": "Turn {turn}",
			"bill.other": "Other calls",
			"bill.since": "Recorded since {time}"
		};
		/**
		* Flatten turns into rows with their offsets. A turn of one call has no
		* subtotal row, as in the grouped view this replaces.
		*/
		function layoutRows(turns) {
			const rows = [];
			let top = 0;
			for (const turn of turns) {
				const turnKey = turn.turn ?? "other";
				if (turn.calls.length > 1) {
					rows.push({
						kind: "head",
						key: `h-${turnKey}`,
						top,
						height: 30,
						...turn.turn !== void 0 ? { turn: turn.turn } : {},
						count: turn.calls.length,
						...turn.cost !== void 0 ? { cost: turn.cost } : {}
					});
					top += 30;
				}
				for (const call of turn.calls) {
					rows.push({
						kind: "call",
						key: `c-${call.seq}`,
						top,
						height: 46,
						call
					});
					top += 46;
				}
			}
			return {
				rows,
				height: top
			};
		}
		/** The first row whose bottom edge is below `offset`. */
		function firstRowBelow(rows, offset) {
			let low = 0;
			let high = rows.length;
			while (low < high) {
				const mid = low + high >> 1;
				const row = rows[mid];
				if (row.top + row.height <= offset) low = mid + 1;
				else high = mid;
			}
			return low;
		}
		/**
		* The rows that intersect the viewport.
		* @param rows - the flattened bill.
		* @param scrollTop - the scroll offset, in px.
		* @param viewport - the viewport height, in px.
		* @returns the index range `[start, end)`.
		*/
		function rowsInView(rows, scrollTop, viewport) {
			const start = firstRowBelow(rows, Math.max(0, scrollTop));
			const end = firstRowBelow(rows, Math.max(0, scrollTop) + Math.max(0, viewport));
			return {
				start,
				end: Math.min(rows.length, Math.max(end + 1, start))
			};
		}
		/** Widen a range of row indexes by the overscan. */
		function withOverscan(range, count) {
			return {
				start: Math.max(0, range.start - 6),
				end: Math.min(count, range.end + 6)
			};
		}
		/**
		* The call positions the viewport shows.
		* @returns the inclusive `BillingCall.seq` range, or `undefined` when no call is in view.
		*/
		function visibleSeqRange(rows, range) {
			let from;
			let to;
			for (let at = range.start; at < range.end; at += 1) {
				const row = rows[at];
				if (row?.kind !== "call") continue;
				from = from === void 0 ? row.call.seq : Math.min(from, row.call.seq);
				to = to === void 0 ? row.call.seq : Math.max(to, row.call.seq);
			}
			return from === void 0 || to === void 0 ? void 0 : {
				from,
				to
			};
		}
		//#endregion
		//#region \0dsh-css:src/client/BillingDock.module.css.mjs
		const css$3 = ".PQKKfG_anchor{min-width:0;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));display:inline-flex}.PQKKfG_pill{box-sizing:border-box;border-radius:var(--dsw-radius-sm);max-width:100%;color:var(--dsw-alias-label-tertiary);font:inherit;font-variant-numeric:tabular-nums;line-height:inherit;white-space:nowrap;cursor:pointer;anchor-name:var(--panel-anchor);background:0 0;border:none;align-items:center;gap:6px;padding:1px 8px;display:inline-flex}.PQKKfG_pill svg{flex:none;width:14px;height:14px}.PQKKfG_pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}@media (hover:hover){.PQKKfG_pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}.PQKKfG_reading{text-overflow:ellipsis;align-items:center;gap:4px;min-width:0;display:inline-flex;overflow:hidden}.PQKKfG_sep{color:var(--dsw-alias-separator-primary);margin:0 2px}.PQKKfG_panel{position-anchor:var(--panel-anchor);z-index:1100;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);width:max-content;min-width:min(320px,100vw - 24px);max-width:min(460px,100vw - 24px);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-secondary);cursor:default;max-height:calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top,12px)));position-area:none;bottom:calc(anchor(top) + 8px);left:anchor(left);transform-origin:0 100%;position-try-fallbacks:--dsh-nt-bill-window, --dsh-nt-bill-opposite;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);border:0;flex-direction:column;place-self:end start;margin:0;padding:14px 16px;font-size:12px;line-height:18px;animation:.15s cubic-bezier(.16,1,.3,1) PQKKfG_billingPanelIn;display:flex;position:fixed;right:12px}@keyframes PQKKfG_billingPanelIn{0%{opacity:0;transform:translateY(6px)scale(.97)}to{opacity:1;transform:translateY(0)scale(1)}}@media (prefers-reduced-motion:reduce){.PQKKfG_panel{animation:none}}@position-try --dsh-nt-bill-window{position-area:none;bottom:calc(anchor(top) + 8px);left:12px;right:12px;align-self:safe end;justify-self:safe end}@position-try --dsh-nt-bill-opposite{top:calc(anchor(bottom) + 8px);bottom:12px;align-self:start}.PQKKfG_title{color:var(--dsw-alias-label-primary);justify-content:space-between;align-items:center;gap:16px;margin-bottom:8px;font-weight:500;display:flex}.PQKKfG_titleLabel{align-items:center;gap:6px;min-width:0;display:inline-flex}.PQKKfG_titleLabel svg{flex:none;width:14px;height:14px}.PQKKfG_titleValue{font-variant-numeric:tabular-nums}.PQKKfG_titleRule{border-top:.5px solid var(--dsw-alias-border-l2);margin-bottom:8px}.PQKKfG_summary{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;font-size:11px;display:flex}.PQKKfG_calls{scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;max-height:280px;padding-right:4px;overflow:hidden auto}.PQKKfG_turn{border-top:.5px solid var(--dsw-alias-border-l2);flex-direction:column;gap:8px;padding:6px 0;display:flex}.PQKKfG_turn:first-child{border-top:0}.PQKKfG_subtotal{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;justify-content:space-between;align-items:center;gap:12px;font-size:11px;display:flex}.PQKKfG_call{font-variant-numeric:tabular-nums;justify-content:space-between;align-items:flex-start;gap:16px;display:flex}.PQKKfG_callLeft{flex-direction:column;gap:2px;min-width:0;display:flex}.PQKKfG_callModel{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;font-size:12px;line-height:17px}.PQKKfG_metaLeft{color:var(--dsw-alias-label-tertiary);flex-wrap:wrap;align-items:center;gap:4px;font-size:11px;line-height:15px;display:flex}.PQKKfG_callRight{text-align:right;flex-direction:column;flex:none;align-items:flex-end;gap:2px;display:flex}.PQKKfG_callCost{color:var(--dsw-alias-label-primary);white-space:nowrap;font-size:12px;line-height:17px}.PQKKfG_metaRight{color:var(--dsw-alias-label-tertiary);flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:4px;font-size:11px;line-height:15px;display:flex}.PQKKfG_originalCost{color:var(--dsw-alias-label-tertiary);white-space:nowrap;text-decoration:line-through}.PQKKfG_groupBadgeWrap{white-space:nowrap;align-items:center;gap:3px;display:inline-flex}.PQKKfG_empty,.PQKKfG_warning,.PQKKfG_since{color:var(--dsw-alias-label-tertiary);padding-top:6px;font-size:11px}.PQKKfG_warning{color:var(--dsw-alias-state-error-primary,#d93025)}.PQKKfG_since{border-top:.5px solid var(--dsw-alias-border-l2);margin-top:6px}.PQKKfG_vlist{width:100%;position:relative}.PQKKfG_vrow{box-sizing:border-box;flex-direction:column;justify-content:center;display:flex;position:absolute;left:0;right:0;overflow:hidden}.PQKKfG_vhead{border-top:.5px solid var(--dsw-alias-border-l2)}.PQKKfG_vhead:first-child{border-top:0}";
		const tagId$3 = "dsh-neartoken/BillingDock.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$3) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$3;
			tag.textContent = css$3;
			document.head.appendChild(tag);
		}
		var BillingDock_module_css_default = {
			"empty": "PQKKfG_empty",
			"sep": "PQKKfG_sep",
			"titleRule": "PQKKfG_titleRule",
			"titleValue": "PQKKfG_titleValue",
			"metaLeft": "PQKKfG_metaLeft",
			"subtotal": "PQKKfG_subtotal",
			"metaRight": "PQKKfG_metaRight",
			"billingPanelIn": "PQKKfG_billingPanelIn",
			"summary": "PQKKfG_summary",
			"warning": "PQKKfG_warning",
			"callRight": "PQKKfG_callRight",
			"vlist": "PQKKfG_vlist",
			"originalCost": "PQKKfG_originalCost",
			"title": "PQKKfG_title",
			"reading": "PQKKfG_reading",
			"callLeft": "PQKKfG_callLeft",
			"panel": "PQKKfG_panel",
			"vrow": "PQKKfG_vrow",
			"titleLabel": "PQKKfG_titleLabel",
			"turn": "PQKKfG_turn",
			"groupBadgeWrap": "PQKKfG_groupBadgeWrap",
			"pill": "PQKKfG_pill",
			"call": "PQKKfG_call",
			"anchor": "PQKKfG_anchor",
			"callModel": "PQKKfG_callModel",
			"callCost": "PQKKfG_callCost",
			"calls": "PQKKfG_calls",
			"vhead": "PQKKfG_vhead",
			"since": "PQKKfG_since"
		};
		//#endregion
		//#region src/client/BillingDock.tsx
		/**
		* Composer dock billing pill and popover for NearToken sessions.
		*
		* Uses DSH's native `--dsw-*` tokens from `StatsPills.module.css` and
		* `stat-dialog.module.css`. Lists calls chronologically so the newest entry
		* stays at the bottom inside a fixed max-height scroll viewport.
		*
		* @module
		*/
		const PROVIDER_ID = "neartoken";
		const POLL_INTERVAL_MS = 1500;
		/** The popover's list height before it is measured; matches .calls max-height. */
		const VIEWPORT_HEIGHT = 280;
		/** How long the visible range must hold still before the site is asked about it. */
		const VISIBLE_SETTLE_MS = 200;
		const clock = new Intl.DateTimeFormat(void 0, {
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23"
		});
		function WalletIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 16 16",
				"aria-hidden": "true",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.2",
				strokeLinejoin: "round",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M12 5V2L2.5 4a1.4 1.4 0 0 0-1 1.5v7A1.5 1.5 0 0 0 3 14h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H2" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "9",
					y: "8",
					width: "6",
					height: "3.5",
					rx: "1"
				})]
			});
		}
		function readSelected(store) {
			const snapshot = store.getSnapshot();
			const picked = snapshot.selected ?? snapshot.current;
			if (picked?.provider !== PROVIDER_ID || typeof picked.model !== "string" || picked.model === "") return null;
			return {
				provider: picked.provider,
				model: picked.model
			};
		}
		function formatRatio(ratio) {
			return `${Number(ratio.toFixed(4))}x`;
		}
		function formatTtft(sec) {
			return `${sec.toFixed(sec >= 10 ? 1 : 2)}s`;
		}
		function formatTps(tps) {
			return String(Math.round(tps));
		}
		function CallRow({ call, t }) {
			const parsedGroup = call.group !== void 0 ? parseGroupLabel(call.group) : void 0;
			const showOriginal = call.originalCost !== void 0 && call.groupRatio !== void 0 && call.groupRatio !== 1;
			const showGroup = parsedGroup !== void 0 || call.groupRatio !== void 0 && call.groupRatio > 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: BillingDock_module_css_default.call,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: BillingDock_module_css_default.callLeft,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: BillingDock_module_css_default.callModel,
						children: call.model
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: BillingDock_module_css_default.metaLeft,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("time", {
								title: new Date(call.time).toLocaleString(),
								children: clock.format(call.time)
							}),
							call.ttftSec !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								"aria-hidden": "true",
								children: "·"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: ["TTFT ", formatTtft(call.ttftSec)] })] }),
							call.tps !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								"aria-hidden": "true",
								children: "·"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: ["TPS ", formatTps(call.tps)] })] })
						]
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: BillingDock_module_css_default.callRight,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: BillingDock_module_css_default.callCost,
						children: call.pending ? t("bill.pending") : call.cost ?? t("bill.missing")
					}), (showOriginal || showGroup) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: BillingDock_module_css_default.metaRight,
						children: [
							showOriginal && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: BillingDock_module_css_default.originalCost,
								children: call.originalCost
							}),
							showOriginal && showGroup && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								"aria-hidden": "true",
								children: "·"
							}),
							showGroup && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: BillingDock_module_css_default.groupBadgeWrap,
								children: [
									parsedGroup?.badges.map((badge, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GroupTag, {
										text: badge.text,
										tone: badge.tone
									}, i)),
									parsedGroup !== void 0 && parsedGroup.label !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: parsedGroup.label }),
									call.groupRatio !== void 0 && call.groupRatio > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RatioChip, { ratio: formatRatio(call.groupRatio) })
								]
							})
						]
					})]
				})]
			});
		}
		function BillDetails({ bill, balance, t, onVisible }) {
			const count = String(bill.count);
			const listRef = (0, react.useRef)(null);
			const layout = (0, react.useMemo)(() => layoutRows(bill.turns), [bill.turns]);
			const [scroll, setScroll] = (0, react.useState)({
				top: 0,
				viewport: VIEWPORT_HEIGHT
			});
			const stickRef = (0, react.useRef)(true);
			const measure = () => {
				const el = listRef.current;
				if (el === null) return;
				stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 46;
				setScroll({
					top: el.scrollTop,
					viewport: el.clientHeight || VIEWPORT_HEIGHT
				});
			};
			(0, react.useLayoutEffect)(() => {
				const el = listRef.current;
				if (el === null) return;
				if (stickRef.current) el.scrollTop = el.scrollHeight;
				setScroll({
					top: el.scrollTop,
					viewport: el.clientHeight || VIEWPORT_HEIGHT
				});
			}, [layout.height]);
			const inView = rowsInView(layout.rows, scroll.top, scroll.viewport);
			const seen = visibleSeqRange(layout.rows, inView);
			const seenFrom = seen?.from;
			const seenTo = seen?.to;
			(0, react.useEffect)(() => {
				const timer = setTimeout(() => {
					onVisible(seenFrom === void 0 || seenTo === void 0 ? void 0 : {
						from: seenFrom,
						to: seenTo
					});
				}, VISIBLE_SETTLE_MS);
				return () => {
					clearTimeout(timer);
				};
			}, [
				seenFrom,
				seenTo,
				onVisible
			]);
			const drawn = withOverscan(inView, layout.rows.length);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: BillingDock_module_css_default.summary,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: bill.settled === bill.count ? t("bill.count", { count }) : t("bill.settled", {
						settled: String(bill.settled),
						count
					}) }), balance !== void 0 && balance !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
						t("bill.balance"),
						" ",
						balance
					] })]
				}),
				bill.count === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: BillingDock_module_css_default.empty,
					children: t("bill.empty")
				}),
				bill.count > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					ref: listRef,
					className: BillingDock_module_css_default.calls,
					tabIndex: 0,
					onScroll: measure,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: BillingDock_module_css_default.vlist,
						style: { height: layout.height },
						children: layout.rows.slice(drawn.start, drawn.end).map((row) => {
							const style = {
								top: row.top,
								height: row.height
							};
							if (row.kind === "call") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: BillingDock_module_css_default.vrow,
								style,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CallRow, {
									call: row.call,
									t
								})
							}, row.key);
							const label = row.turn === void 0 ? t("bill.other") : t("bill.turn", { turn: String(row.turn) });
							return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: `${BillingDock_module_css_default.vrow} ${BillingDock_module_css_default.vhead}`,
								style,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: BillingDock_module_css_default.subtotal,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
										label,
										" · ",
										t("bill.count", { count: String(row.count) })
									] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: row.cost ?? "—" })]
								})
							}, row.key);
						})
					})
				}),
				bill.since !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: BillingDock_module_css_default.since,
					children: t("bill.since", { time: new Date(bill.since).toLocaleString() })
				})
			] });
		}
		function BillingDock(props) {
			const { sessionId, api, t, directory, useSession, useDocumentPortal } = props;
			const running = useSession((state) => state.running);
			const snapshot = (0, react.useSyncExternalStore)((listener) => directory.subscribe(listener), () => directory.getSnapshot());
			const selected = readSelected({
				subscribe: () => () => {},
				getSnapshot: () => snapshot
			});
			const model = selected?.model;
			const [open, setOpen] = (0, react.useState)(false);
			const [state, setState] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)(void 0);
			const [visible, setVisible] = (0, react.useState)(void 0);
			const onVisible = (0, react.useCallback)((range) => {
				setVisible((prev) => prev?.from === range?.from && prev?.to === range?.to ? prev : range);
			}, []);
			const buttonRef = (0, react.useRef)(null);
			const menuRef = (0, react.useRef)(null);
			const revisionRef = (0, react.useRef)(0);
			const openRef = (0, react.useRef)(false);
			openRef.current = open;
			const visibleRef = (0, react.useRef)(visible);
			visibleRef.current = visible;
			const id = `neartoken-bill-${(0, react.useId)().replace(/[^a-z0-9]/gi, "")}`;
			const anchorStyle = { "--panel-anchor": `--${id}` };
			const Portal = useDocumentPortal();
			(0, react.useEffect)(() => {
				setOpen(false);
			}, [sessionId, selected?.provider]);
			(0, react.useEffect)(() => {
				if (!open) return;
				const onPointerDown = (event) => {
					const target = event.target;
					if (target !== null && (buttonRef.current?.contains(target) || menuRef.current?.contains(target))) return;
					setOpen(false);
				};
				const onKeyDown = (event) => {
					if (event.key === "Escape") setOpen(false);
				};
				document.addEventListener("pointerdown", onPointerDown, true);
				document.addEventListener("keydown", onKeyDown, true);
				return () => {
					document.removeEventListener("pointerdown", onPointerDown, true);
					document.removeEventListener("keydown", onKeyDown, true);
				};
			}, [open]);
			(0, react.useEffect)(() => {
				if (model === void 0) {
					revisionRef.current += 1;
					setState(null);
					setError(void 0);
					return;
				}
				let cancelled = false;
				let timer;
				const load = async () => {
					const reqId = ++revisionRef.current;
					let next;
					try {
						next = openRef.current ? await api.billing({
							sessionId,
							model,
							billing: "update",
							...visibleRef.current !== void 0 ? { visible: visibleRef.current } : {}
						}) : await api.billing({
							sessionId,
							model
						});
						if (!cancelled && reqId === revisionRef.current) {
							setState(next);
							setError(void 0);
						}
					} catch (err) {
						if (!cancelled && reqId === revisionRef.current) setError(err instanceof Error ? err.message : String(err));
					} finally {
						if (!cancelled && reqId === revisionRef.current && (running || next?.settling === true)) timer = setTimeout(() => {
							load();
						}, POLL_INTERVAL_MS);
					}
				};
				load();
				return () => {
					cancelled = true;
					if (timer !== void 0) clearTimeout(timer);
				};
			}, [
				api,
				sessionId,
				model,
				running,
				open,
				visible
			]);
			if (selected === null || state === null) return null;
			const cost = state.pending ? t("bill.pending") : state.cost ?? "—";
			const title = [
				t("bill.title"),
				`${t("bill.cost")} ${cost}`,
				state.balance ? `${t("bill.balance")} ${state.balance}` : ""
			].filter(Boolean).join(" · ");
			const onKeyDownCapture = (event) => {
				if (event.key === "Escape") {
					event.stopPropagation();
					setOpen(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: BillingDock_module_css_default.anchor,
				style: anchorStyle,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					ref: buttonRef,
					type: "button",
					className: BillingDock_module_css_default.pill,
					title: open ? void 0 : title,
					"aria-label": title,
					"aria-haspopup": "dialog",
					"aria-expanded": open,
					"aria-controls": open ? id : void 0,
					onClick: () => setOpen((prev) => !prev),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(WalletIcon, {}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: BillingDock_module_css_default.reading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
							t("bill.cost"),
							" ",
							cost
						] }), state.balance !== void 0 && state.balance !== "" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: BillingDock_module_css_default.sep,
							"aria-hidden": "true",
							children: "·"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
							t("bill.balance"),
							" ",
							state.balance
						] })] })]
					})]
				}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Portal, {
					onKeyDownCapture,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						ref: menuRef,
						id,
						role: "dialog",
						"aria-label": t("bill.title"),
						style: anchorStyle,
						className: BillingDock_module_css_default.panel,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: BillingDock_module_css_default.title,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: BillingDock_module_css_default.titleLabel,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(WalletIcon, {}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("bill.title") })]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: BillingDock_module_css_default.titleValue,
									children: state.billing?.total ?? "—"
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: BillingDock_module_css_default.titleRule }),
							error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								role: "alert",
								className: BillingDock_module_css_default.warning,
								children: error
							}),
							state.billing !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BillDetails, {
								bill: state.billing,
								balance: state.balance,
								t,
								onVisible
							}) : error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: BillingDock_module_css_default.empty,
								children: t("bill.loading")
							}) : null
						]
					})
				})]
			});
		}
		/** Register the NearToken composer-dock billing pill and popover. */
		function registerBillingDock(scope, api, t) {
			const DockEntry = (props) => {
				const directory = scope.modelDirectories.directoryFor(props.sessionId).store;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BillingDock, {
					sessionId: props.sessionId,
					api,
					t,
					directory,
					useSession: props.useSession,
					useDocumentPortal: props.useDocumentPortal
				});
			};
			scope.slots.inject("conversation.composer.dock", () => scope.slots.register({
				name: "conversation.composer.dock",
				id: "neartoken-billing",
				order: 2,
				locale: NS
			}, DockEntry));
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
		const css$2 = "._02HI2q_section{max-width:720px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:12px;display:flex}._02HI2q_title{color:var(--dsw-alias-label-primary);margin:0 0 4px;font-size:16px;font-weight:500;line-height:24px}._02HI2q_card{box-sizing:border-box;border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl);flex-direction:column;gap:12px;padding:16px;display:flex}._02HI2q_divider{border-top:.5px solid var(--dsw-alias-border-l2)}._02HI2q_identityRow{align-items:center;gap:12px;min-width:0;display:flex}._02HI2q_avatar{box-sizing:border-box;corner-shape:round;background:var(--dsw-alias-bg-module-platform);width:36px;height:36px;color:var(--dsw-alias-label-secondary);user-select:none;border-radius:50%;flex:none;justify-content:center;align-items:center;font-size:14px;font-weight:500;display:inline-flex}._02HI2q_identityCopy{flex-direction:column;flex:auto;gap:2px;min-width:0;display:flex}._02HI2q_identityHead{flex-wrap:wrap;align-items:center;gap:8px;min-width:0;display:flex}._02HI2q_accountName{color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500;line-height:22px;overflow:hidden}._02HI2q_handle{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;overflow:hidden}._02HI2q_signOutBtn{flex:none;margin-left:auto}._02HI2q_heroMetrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;margin:0;display:grid}._02HI2q_heroMetric{flex-direction:column;gap:2px;min-width:0;display:flex}._02HI2q_metricLabel{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._02HI2q_metricValue{font-variant-numeric:tabular-nums;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);margin:0;font-size:18px;font-weight:500;line-height:26px}._02HI2q_valueRow{align-items:center;gap:6px;display:flex}._02HI2q_iconBtn{box-sizing:border-box;border-radius:var(--dsw-radius-sm);width:24px;height:24px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}._02HI2q_iconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._02HI2q_iconBtn:disabled{opacity:.45;cursor:default}._02HI2q_iconBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}@keyframes _02HI2q_spin{to{transform:rotate(360deg)}}._02HI2q_spin{animation:.9s linear infinite _02HI2q_spin}._02HI2q_detailList{flex-direction:column;gap:8px;margin:0;display:flex}._02HI2q_detailRow{justify-content:space-between;align-items:center;gap:16px;min-height:24px;font-size:13px;line-height:20px;display:flex}._02HI2q_detailRowTop{align-items:flex-start}._02HI2q_detailLabel{color:var(--dsw-alias-label-secondary);flex:none;margin:0}._02HI2q_detailValue{text-align:right;font-variant-numeric:tabular-nums;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;margin:0}._02HI2q_voucherList{flex-direction:column;flex:auto;gap:4px;min-width:0;margin:0;display:flex}._02HI2q_voucherRow{justify-content:flex-end;align-items:baseline;gap:10px;font-size:13px;line-height:20px;display:flex}._02HI2q_voucherGroup{color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._02HI2q_voucherAmount{color:var(--dsw-alias-state-success-primary);font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:500}._02HI2q_voucherEmpty{text-align:right;color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._02HI2q_inviteLink{color:var(--dsw-alias-link);vertical-align:bottom;align-items:center;gap:2px;margin:0 2px;font-weight:500;text-decoration:none;display:inline-flex}._02HI2q_inviteLink:hover{text-underline-offset:3px;text-decoration:underline dotted}._02HI2q_inviteLink:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;border-radius:var(--dsw-radius-xs)}._02HI2q_insetPanel{box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:10px;padding:14px 16px;display:flex}._02HI2q_codeRow{align-items:center;gap:10px;display:flex}._02HI2q_label{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px}._02HI2q_code{font-family:var(--ds-font-family-code);letter-spacing:.08em;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);user-select:all;padding:4px 12px;font-size:18px;font-weight:500;line-height:26px}._02HI2q_linkRow{flex-direction:column;gap:4px;display:flex}._02HI2q_linkLine{align-items:flex-start;gap:8px;display:flex}._02HI2q_link{min-width:0;font-family:var(--ds-font-family-code);word-break:break-all;color:var(--dsw-alias-link);user-select:all;flex:auto;font-size:12px;line-height:18px;text-decoration:none}._02HI2q_link:hover{text-underline-offset:3px;text-decoration:underline dotted}._02HI2q_actions{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._02HI2q_topup{flex-direction:column;gap:10px;display:flex}._02HI2q_topupChips{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._02HI2q_topupChip{box-sizing:border-box;min-width:52px;height:28px;font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;flex:none;padding:0 12px;font-size:12px;line-height:18px}._02HI2q_topupChip:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}._02HI2q_topupChip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}._02HI2q_topupChipActive,._02HI2q_topupChipActive:hover:not(:disabled){background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:#0000;font-weight:500}._02HI2q_topupBar{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._02HI2q_topupInput{flex:0 160px;width:160px}._02HI2q_cardHeadRow{justify-content:space-between;align-items:center;gap:10px;display:flex}._02HI2q_cardTitle{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:500;line-height:22px}._02HI2q_usageControl{flex:none}._02HI2q_usageBody{flex-direction:column;gap:12px;display:flex}._02HI2q_tally{color:var(--dsw-alias-label-tertiary);margin-left:6px;font-size:12px;font-weight:400}._02HI2q_plotPanel{--usage-plot-height:132px;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:6px;padding:14px 14px 10px;display:flex}._02HI2q_plotRow{grid-template-columns:44px minmax(0,1fr);gap:6px;display:grid}._02HI2q_yScale{height:var(--usage-plot-height);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;position:relative}._02HI2q_yTick{white-space:nowrap;position:absolute;right:4px}._02HI2q_plot{height:var(--usage-plot-height);position:relative}._02HI2q_gridLine{background:var(--dsw-alias-border-l2);height:1px;position:absolute;left:0;right:0}._02HI2q_gridBase{background:var(--dsw-alias-border-l4);top:auto;bottom:0}._02HI2q_chart{width:100%;height:100%;display:block;position:absolute;inset:0}._02HI2q_hit{fill:#0000;pointer-events:all;transition:fill .1s}._02HI2q_hit:hover{fill:var(--dsw-alias-interactive-bg-hover)}._02HI2q_axisRow{grid-template-columns:44px minmax(0,1fr);gap:6px;display:grid}._02HI2q_axis{font-variant-numeric:tabular-nums;height:14px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;position:relative}._02HI2q_axisLabel{white-space:nowrap;position:absolute;top:0}._02HI2q_legend{color:var(--dsw-alias-label-secondary);flex-wrap:wrap;align-items:center;gap:6px 16px;font-size:12px;line-height:18px;display:flex}._02HI2q_legendItem{align-items:center;gap:6px;min-width:0;max-width:100%;display:inline-flex}._02HI2q_swatch{corner-shape:round;border-radius:50%;flex:none;width:7px;height:7px}._02HI2q_legendName{text-overflow:ellipsis;white-space:nowrap;min-width:0;max-width:150px;overflow:hidden}._02HI2q_legendCost{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;flex:none}._02HI2q_series0{fill:#4a72a8;background-color:#4a72a8}._02HI2q_series1{fill:#6ba8d6;background-color:#6ba8d6}._02HI2q_series2{fill:#7ab893;background-color:#7ab893}._02HI2q_series3{fill:#9f8fd1;background-color:#9f8fd1}._02HI2q_series4{fill:#d9a441;background-color:#d9a441}._02HI2q_series5{fill:#8c96a6;background-color:#8c96a6}._02HI2q_settingList{flex-direction:column;display:flex}._02HI2q_settingRow{justify-content:space-between;align-items:center;gap:16px;min-height:32px;display:flex}._02HI2q_settingList ._02HI2q_settingRow{padding:10px 0}._02HI2q_settingList ._02HI2q_settingRow+._02HI2q_settingRow{border-top:.5px solid var(--dsw-alias-border-l2)}._02HI2q_settingLabel{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}._02HI2q_segmented{box-sizing:border-box;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover);flex-wrap:wrap;align-items:center;gap:2px;max-width:100%;padding:4px;display:inline-flex}._02HI2q_segment{box-sizing:border-box;border-radius:var(--dsw-radius-sm);height:28px;color:var(--dsw-alias-label-secondary);font:inherit;white-space:nowrap;cursor:pointer;background:0 0;border:0;padding:0 12px;font-size:12px;font-weight:500;line-height:18px;transition:background-color .12s,color .12s}._02HI2q_segment:hover:not(:disabled){color:var(--dsw-alias-label-primary)}._02HI2q_segment:disabled{opacity:.4;cursor:default}._02HI2q_segment:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}._02HI2q_segmentOn,._02HI2q_segmentOn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft)}._02HI2q_endpointRow{align-items:center;gap:8px;display:flex}._02HI2q_endpointInput{flex:auto;min-width:0}._02HI2q_cardToggle{border-radius:var(--dsw-radius-sm);width:100%;min-width:0;color:inherit;font:inherit;text-align:left;cursor:pointer;background:0 0;border:0;flex:auto;align-items:center;gap:8px;padding:0;display:flex}._02HI2q_cardToggle:focus-visible,._02HI2q_chevronBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}._02HI2q_chevronBtn{box-sizing:border-box;border-radius:var(--dsw-radius-sm);width:24px;height:24px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;flex:none;justify-content:center;align-items:center;margin-right:-4px;padding:0;display:inline-flex}._02HI2q_chevronBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._02HI2q_count{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);align-items:center;gap:8px;margin-left:auto;font-size:12px;line-height:18px;display:inline-flex}._02HI2q_countTotal{color:var(--dsw-alias-label-tertiary)}._02HI2q_countDot{corner-shape:round;background:var(--dsw-alias-label-caption);border-radius:50%;width:3px;height:3px}._02HI2q_countPicked{color:var(--dsw-alias-label-secondary)}._02HI2q_chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .12s}._02HI2q_chevronOpen{transform:rotate(180deg)}._02HI2q_cardBody{border-top:.5px solid var(--dsw-alias-border-l2);flex-direction:column;gap:12px;padding-top:12px;display:flex}._02HI2q_intro{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._02HI2q_form{flex-direction:column;gap:10px;display:flex}._02HI2q_hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:18px}._02HI2q_notice{color:var(--dsw-alias-state-warn-label);white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:12px;line-height:18px}._02HI2q_savedText{color:var(--dsw-alias-state-success-primary);font-size:12px;line-height:18px}._02HI2q_wordGrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;display:grid}._02HI2q_wordField{flex-direction:column;gap:6px;min-width:0;display:flex}._02HI2q_textarea{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);width:100%;min-height:68px;color:var(--dsw-alias-label-primary);font-family:var(--ds-font-family-code);resize:vertical;padding:8px 10px;font-size:12px;line-height:18px}._02HI2q_textarea::placeholder{color:var(--dsw-alias-label-dimmed)}._02HI2q_textarea:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}._02HI2q_searchInput{box-sizing:border-box;width:100%}._02HI2q_toolbar{flex-wrap:wrap;align-items:center;gap:8px;display:flex}._02HI2q_autosave{color:var(--dsw-alias-label-tertiary);margin-left:auto;font-size:12px;line-height:18px}._02HI2q_toolbar ._02HI2q_savedText{margin-left:auto}._02HI2q_list{border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);flex-direction:column;max-height:320px;padding:4px;display:flex;overflow-y:auto}._02HI2q_list:has(._02HI2q_metaEditor){max-height:520px}._02HI2q_modelRow,._02HI2q_imageRow{border-radius:var(--dsw-radius-sm);align-items:center;gap:8px;min-height:32px;padding:3px 8px;display:flex}._02HI2q_modelRow:hover,._02HI2q_imageRow:hover{background:var(--dsw-alias-interactive-bg-hover)}._02HI2q_rowCheck{flex:auto;min-width:0;font-size:13px;line-height:20px}._02HI2q_rowCheck>span{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._02HI2q_rowMeta{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;flex:none;align-items:center;gap:6px;font-size:12px;line-height:18px;display:inline-flex}._02HI2q_rowRatio{color:var(--dsw-alias-label-secondary)}._02HI2q_metaBtn{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs);height:22px;color:var(--dsw-alias-label-tertiary);font:inherit;cursor:pointer;background:0 0;flex:none;padding:0 8px;font-size:11px;line-height:18px}._02HI2q_metaBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}._02HI2q_metaBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}._02HI2q_metaBtnOn{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}._02HI2q_metaEditor{border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;flex:none;gap:10px;margin:4px 0 6px;padding:12px 14px;display:flex}._02HI2q_metaHead{flex-wrap:wrap;align-items:baseline;gap:8px;display:flex}._02HI2q_metaTitle{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px}._02HI2q_metaIntro{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}._02HI2q_metaField{grid-template-columns:128px 136px minmax(0,1fr);align-items:center;gap:12px;font-size:13px;line-height:20px;display:grid}._02HI2q_metaFieldWide{grid-template-columns:128px minmax(0,1fr)}._02HI2q_metaLabel{color:var(--dsw-alias-label-secondary);white-space:nowrap}._02HI2q_metaInput{box-sizing:border-box;width:100%;height:30px;font:inherit;font-variant-numeric:tabular-nums;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);outline:none;padding:0 10px;font-size:13px;line-height:20px}._02HI2q_metaInput:focus{border-color:var(--dsw-alias-state-business-primary)}._02HI2q_metaInput::placeholder{color:var(--dsw-alias-label-dimmed)}._02HI2q_metaHint{min-width:0;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;font-size:12px;line-height:18px}._02HI2q_metaChecksWrap{flex-wrap:wrap;align-items:center;gap:6px 16px;min-width:0;display:flex}._02HI2q_metaChecks{flex-wrap:wrap;align-items:center;gap:8px 16px;display:flex}._02HI2q_metaCheck{white-space:nowrap;font-size:13px;line-height:20px}._02HI2q_metaActions{align-items:center;gap:8px;margin-top:2px;display:flex}._02HI2q_tip{z-index:40;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);width:280px;max-height:240px;box-shadow:var(--dsw-elevation-panel);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);pointer-events:none;border:0;flex-direction:column;gap:4px;padding:8px 10px;font-size:12px;line-height:18px;display:flex;position:fixed;overflow-y:auto}._02HI2q_tipTitle{color:var(--dsw-alias-label-tertiary);font-weight:500}._02HI2q_tipRow{justify-content:space-between;align-items:baseline;gap:10px;display:flex}._02HI2q_tipGroup{min-width:0;color:var(--dsw-alias-label-primary);align-items:center;gap:4px;display:flex;overflow:hidden}._02HI2q_tipGroupName{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._02HI2q_selectInput{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background-color:var(--dsw-alias-bg-layer-1);max-width:220px;height:28px;color:var(--dsw-alias-label-primary);font:inherit;appearance:none;cursor:pointer;background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");background-position:right 8px center;background-repeat:no-repeat;background-size:12px 12px;flex:0 200px;padding:0 28px 0 8px;font-size:12px;line-height:18px}._02HI2q_selectInput:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}._02HI2q_selectInput:disabled{opacity:.45;cursor:default}@media (prefers-reduced-motion:reduce){._02HI2q_chevron,._02HI2q_segment,._02HI2q_hit,._02HI2q_spin{transition:none;animation:none}}@media (width<=520px){._02HI2q_wordGrid{grid-template-columns:minmax(0,1fr)}._02HI2q_metaField,._02HI2q_metaFieldWide{grid-template-columns:minmax(0,1fr);gap:6px}}";
		const tagId$2 = "dsh-neartoken/NearTokenSection.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$2;
			tag.textContent = css$2;
			document.head.appendChild(tag);
		}
		var NearTokenSection_module_css_default = {
			"metaChecks": "_02HI2q_metaChecks",
			"toolbar": "_02HI2q_toolbar",
			"handle": "_02HI2q_handle",
			"tip": "_02HI2q_tip",
			"countDot": "_02HI2q_countDot",
			"card": "_02HI2q_card",
			"legendName": "_02HI2q_legendName",
			"intro": "_02HI2q_intro",
			"metaInput": "_02HI2q_metaInput",
			"voucherAmount": "_02HI2q_voucherAmount",
			"searchInput": "_02HI2q_searchInput",
			"rowMeta": "_02HI2q_rowMeta",
			"detailRowTop": "_02HI2q_detailRowTop",
			"hint": "_02HI2q_hint",
			"endpointRow": "_02HI2q_endpointRow",
			"countTotal": "_02HI2q_countTotal",
			"metaEditor": "_02HI2q_metaEditor",
			"series3": "_02HI2q_series3",
			"cardToggle": "_02HI2q_cardToggle",
			"metaLabel": "_02HI2q_metaLabel",
			"settingList": "_02HI2q_settingList",
			"cardHeadRow": "_02HI2q_cardHeadRow",
			"detailList": "_02HI2q_detailList",
			"textarea": "_02HI2q_textarea",
			"voucherRow": "_02HI2q_voucherRow",
			"metaCheck": "_02HI2q_metaCheck",
			"legend": "_02HI2q_legend",
			"settingRow": "_02HI2q_settingRow",
			"voucherGroup": "_02HI2q_voucherGroup",
			"tipTitle": "_02HI2q_tipTitle",
			"topupChips": "_02HI2q_topupChips",
			"endpointInput": "_02HI2q_endpointInput",
			"accountName": "_02HI2q_accountName",
			"section": "_02HI2q_section",
			"plotRow": "_02HI2q_plotRow",
			"metricValue": "_02HI2q_metricValue",
			"usageBody": "_02HI2q_usageBody",
			"metaHead": "_02HI2q_metaHead",
			"identityCopy": "_02HI2q_identityCopy",
			"tipGroupName": "_02HI2q_tipGroupName",
			"tipRow": "_02HI2q_tipRow",
			"actions": "_02HI2q_actions",
			"modelRow": "_02HI2q_modelRow",
			"chart": "_02HI2q_chart",
			"legendItem": "_02HI2q_legendItem",
			"series1": "_02HI2q_series1",
			"segmentOn": "_02HI2q_segmentOn",
			"tally": "_02HI2q_tally",
			"spin": "_02HI2q_spin",
			"savedText": "_02HI2q_savedText",
			"tipGroup": "_02HI2q_tipGroup",
			"topup": "_02HI2q_topup",
			"topupChipActive": "_02HI2q_topupChipActive",
			"cardBody": "_02HI2q_cardBody",
			"yScale": "_02HI2q_yScale",
			"autosave": "_02HI2q_autosave",
			"heroMetrics": "_02HI2q_heroMetrics",
			"detailRow": "_02HI2q_detailRow",
			"topupBar": "_02HI2q_topupBar",
			"avatar": "_02HI2q_avatar",
			"link": "_02HI2q_link",
			"wordField": "_02HI2q_wordField",
			"list": "_02HI2q_list",
			"signOutBtn": "_02HI2q_signOutBtn",
			"detailLabel": "_02HI2q_detailLabel",
			"yTick": "_02HI2q_yTick",
			"divider": "_02HI2q_divider",
			"settingLabel": "_02HI2q_settingLabel",
			"metaTitle": "_02HI2q_metaTitle",
			"series4": "_02HI2q_series4",
			"metaFieldWide": "_02HI2q_metaFieldWide",
			"axisRow": "_02HI2q_axisRow",
			"identityRow": "_02HI2q_identityRow",
			"metricLabel": "_02HI2q_metricLabel",
			"rowRatio": "_02HI2q_rowRatio",
			"chevron": "_02HI2q_chevron",
			"linkRow": "_02HI2q_linkRow",
			"metaBtnOn": "_02HI2q_metaBtnOn",
			"metaField": "_02HI2q_metaField",
			"voucherEmpty": "_02HI2q_voucherEmpty",
			"gridLine": "_02HI2q_gridLine",
			"identityHead": "_02HI2q_identityHead",
			"title": "_02HI2q_title",
			"axisLabel": "_02HI2q_axisLabel",
			"hit": "_02HI2q_hit",
			"topupInput": "_02HI2q_topupInput",
			"usageControl": "_02HI2q_usageControl",
			"metaChecksWrap": "_02HI2q_metaChecksWrap",
			"detailValue": "_02HI2q_detailValue",
			"segmented": "_02HI2q_segmented",
			"codeRow": "_02HI2q_codeRow",
			"code": "_02HI2q_code",
			"legendCost": "_02HI2q_legendCost",
			"rowCheck": "_02HI2q_rowCheck",
			"cardTitle": "_02HI2q_cardTitle",
			"inviteLink": "_02HI2q_inviteLink",
			"form": "_02HI2q_form",
			"notice": "_02HI2q_notice",
			"metaBtn": "_02HI2q_metaBtn",
			"metaIntro": "_02HI2q_metaIntro",
			"topupChip": "_02HI2q_topupChip",
			"gridBase": "_02HI2q_gridBase",
			"segment": "_02HI2q_segment",
			"imageRow": "_02HI2q_imageRow",
			"linkLine": "_02HI2q_linkLine",
			"series5": "_02HI2q_series5",
			"chevronBtn": "_02HI2q_chevronBtn",
			"plotPanel": "_02HI2q_plotPanel",
			"series2": "_02HI2q_series2",
			"wordGrid": "_02HI2q_wordGrid",
			"chevronOpen": "_02HI2q_chevronOpen",
			"metaHint": "_02HI2q_metaHint",
			"insetPanel": "_02HI2q_insetPanel",
			"selectInput": "_02HI2q_selectInput",
			"label": "_02HI2q_label",
			"series0": "_02HI2q_series0",
			"plot": "_02HI2q_plot",
			"count": "_02HI2q_count",
			"voucherList": "_02HI2q_voucherList",
			"heroMetric": "_02HI2q_heroMetric",
			"swatch": "_02HI2q_swatch",
			"countPicked": "_02HI2q_countPicked",
			"metaActions": "_02HI2q_metaActions",
			"axis": "_02HI2q_axis",
			"valueRow": "_02HI2q_valueRow",
			"iconBtn": "_02HI2q_iconBtn"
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
					}) : null,
					status?.configured === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SpotlightSettings, {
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
		* The window is re-read whenever the range switch moves. When the endpoint is
		* unsupported or out of reach, it answers a reason instead of a window, so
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
				image: false,
				audio: false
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
			* Open one model's meta editor, seeded from its stored override or the site declaration.
			* @param entry - the model row the editor belongs to.
			*/
			const openEditor = (entry) => {
				const stored = meta[entry.model];
				const initialInput = stored?.input ?? entry.input;
				setEditing(entry.model);
				setNotice(void 0);
				setDraft({
					contextWindow: stored?.contextWindow === void 0 ? "" : String(stored.contextWindow),
					maxTokens: stored?.maxTokens === void 0 ? "" : String(stored.maxTokens),
					text: initialInput === void 0 || initialInput.length === 0 ? true : initialInput.includes("text"),
					image: initialInput === void 0 || initialInput.length === 0 ? false : initialInput.includes("image"),
					audio: initialInput === void 0 || initialInput.length === 0 ? false : initialInput.includes("audio")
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
				if (!draft.text && !draft.image && !draft.audio) {
					setNotice(t("meta.needModality"));
					return;
				}
				const input = [
					...draft.text ? ["text"] : [],
					...draft.image ? ["image"] : [],
					...draft.audio ? ["audio"] : []
				];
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
												className: `${NearTokenSection_module_css_default.metaField} ${NearTokenSection_module_css_default.metaFieldWide}`,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: NearTokenSection_module_css_default.metaLabel,
													children: t("meta.input")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: NearTokenSection_module_css_default.metaChecksWrap,
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
														className: NearTokenSection_module_css_default.metaChecks,
														children: [
															/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
																className: NearTokenSection_module_css_default.metaCheck,
																label: t("meta.inputText"),
																checked: draft.text,
																onChange: (checked) => {
																	setDraft((current) => ({
																		...current,
																		text: checked
																	}));
																}
															}),
															/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
																className: NearTokenSection_module_css_default.metaCheck,
																label: t("meta.inputImage"),
																checked: draft.image,
																onChange: (checked) => {
																	setDraft((current) => ({
																		...current,
																		image: checked
																	}));
																}
															}),
															/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Checkbox, {
																className: NearTokenSection_module_css_default.metaCheck,
																label: t("meta.inputAudio"),
																checked: draft.audio,
																onChange: (checked) => {
																	setDraft((current) => ({
																		...current,
																		audio: checked
																	}));
																}
															})
														]
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: NearTokenSection_module_css_default.metaHint,
														children: entry.input === void 0 || entry.input.length === 0 ? t("meta.undeclared") : t("meta.declaredInput", { value: entry.input.join(" + ") })
													})]
												})]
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
		/**
		* Spotlight settings card: enable toggle, model/group selector, effort level
		* (`low` / `medium` / `max`), score threshold, min-chars budget, and probe test.
		*/
		function SpotlightSettings({ api, t }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [state, setState] = (0, react.useState)(void 0);
			const [enabled, setEnabled] = (0, react.useState)(false);
			const [showVisualization, setShowVisualization] = (0, react.useState)(true);
			const [model, setModel] = (0, react.useState)("Whiskers");
			const [group, setGroup] = (0, react.useState)("");
			const [thinking, setThinking] = (0, react.useState)("med");
			const [budgetChars, setBudgetChars] = (0, react.useState)("3000");
			const [busy, setBusy] = (0, react.useState)(false);
			const [probing, setProbing] = (0, react.useState)(false);
			const [probeMsg, setProbeMsg] = (0, react.useState)(void 0);
			const [saved, setSaved] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const adopt = (0, react.useCallback)((next) => {
				setState(next);
				setEnabled(next.enabled);
				setShowVisualization(next.showVisualization);
				setModel(next.model);
				setGroup(next.group);
				setThinking(next.thinking);
				setBudgetChars(String(next.budgetChars ?? 3e3));
			}, []);
			(0, react.useEffect)(() => {
				let alive = true;
				api.spotlight().then((next) => {
					if (alive) adopt(next);
				}).catch((failure) => {
					if (alive) setError(t("spotlight.failed", { message: messageOf(failure) }));
				});
				return () => {
					alive = false;
				};
			}, [
				api,
				adopt,
				t
			]);
			const modelEntries = state?.models ?? [];
			const activeEntry = modelEntries.find((entry) => entry.model === model);
			const groups = activeEntry?.groups ?? [];
			const efforts = activeEntry?.thinkingLevels ?? SPOTLIGHT_THINKING_LEVELS;
			const save = async () => {
				setBusy(true);
				setSaved(false);
				setError(void 0);
				try {
					const parsedBudget = Math.max(400, Math.min(2e4, Number.parseInt(budgetChars, 10) || 3e3));
					const next = await api.saveSpotlight({
						enabled,
						showVisualization,
						model: model.trim() || "Whiskers",
						group,
						thinking,
						budgetChars: parsedBudget
					});
					adopt(next);
					setSaved(true);
				} catch (failure) {
					setError(t("spotlight.failed", { message: messageOf(failure) }));
				} finally {
					setBusy(false);
				}
			};
			const probe = async () => {
				setProbing(true);
				setProbeMsg(void 0);
				setError(void 0);
				try {
					const res = await api.probeSpotlight(model, group);
					if (res.ok) setProbeMsg(t("spotlight.probeOk", { status: String(res.status) }));
					else setProbeMsg(t("spotlight.probeFail", {
						status: String(res.status),
						message: res.message ?? res.error ?? ""
					}));
				} catch (failure) {
					setError(t("spotlight.failed", { message: messageOf(failure) }));
				} finally {
					setProbing(false);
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
							children: t("spotlight.title")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: NearTokenSection_module_css_default.count,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countPicked,
									children: t(enabled ? "spotlight.on" : "spotlight.off")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: NearTokenSection_module_css_default.countDot,
									"aria-hidden": "true"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: NearTokenSection_module_css_default.countTotal,
									children: [
										model,
										" · ",
										thinking
									]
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
							children: t("spotlight.intro")
						}),
						state === void 0 ? error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: NearTokenSection_module_css_default.hint,
							children: t("spotlight.loading")
						}) : null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: NearTokenSection_module_css_default.form,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.enable")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
										checked: enabled,
										label: t("spotlight.enable"),
										onChange: (next) => {
											setSaved(false);
											setEnabled(next);
										}
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.showVisualization")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
										checked: showVisualization,
										label: t("spotlight.showVisualization"),
										onChange: (next) => {
											setSaved(false);
											setShowVisualization(next);
										}
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.model")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
										className: NearTokenSection_module_css_default.selectInput,
										value: model,
										onChange: (event) => {
											setSaved(false);
											setModel(event.target.value);
											setGroup("");
										},
										children: modelEntries.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: model,
											children: model
										}) : modelEntries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: entry.model,
											children: entry.model
										}, entry.model))
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.group")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
										className: NearTokenSection_module_css_default.selectInput,
										value: group,
										onChange: (event) => {
											setSaved(false);
											setGroup(event.target.value);
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: "",
											children: t("spotlight.groupAuto")
										}), groups.map((name) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: name,
											children: name
										}, name))]
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.thinking")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
										className: NearTokenSection_module_css_default.selectInput,
										value: thinking,
										onChange: (event) => {
											setSaved(false);
											setThinking(event.target.value);
										},
										children: efforts.map((level) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: level,
											children: level
										}, level))
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.settingRow,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: NearTokenSection_module_css_default.settingLabel,
										children: t("spotlight.budgetChars")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
										type: "text",
										inputMode: "numeric",
										value: budgetChars,
										onChange: (event) => {
											setSaved(false);
											setBudgetChars(event.target.value);
										}
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: NearTokenSection_module_css_default.actions,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											variant: "primary",
											size: "sm",
											disabled: busy,
											onClick: save,
											children: busy ? t("spotlight.saving") : t("spotlight.save")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
											size: "sm",
											disabled: probing,
											onClick: probe,
											children: probing ? t("spotlight.probing") : t("spotlight.probe")
										}),
										saved ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: NearTokenSection_module_css_default.hint,
											children: t("spotlight.saved")
										}) : null
									]
								}),
								probeMsg === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: NearTokenSection_module_css_default.hint,
									children: probeMsg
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
		//#endregion
		//#region \0dsh-css:src/client/SpotlightResultView.module.css.mjs
		const css$1 = ".QGSMwW_root{border:1px solid var(--border,#7f7f7f38);background:var(--card,transparent);border-radius:6px;font-size:12px;overflow:hidden}.QGSMwW_header{border-bottom:1px solid var(--border,#7f7f7f2e);background:var(--content,#7f7f7f0d);flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:6px 10px;display:flex}.QGSMwW_headerLeft{align-items:center;gap:8px;min-width:0;display:flex}.QGSMwW_toolBadge{background:var(--secondary,#7f7f7f29);border-radius:4px;padding:1px 6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px;font-weight:600}.QGSMwW_summaryText{text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;overflow:hidden}.QGSMwW_headerRight{white-space:nowrap;align-items:center;gap:8px;display:flex}.QGSMwW_meta{opacity:.72;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}.QGSMwW_toggle{border:1px solid var(--border,#7f7f7f3d);border-radius:4px;display:inline-flex;overflow:hidden}.QGSMwW_toggleBtn{color:inherit;cursor:pointer;opacity:.72;background:0 0;border:0;padding:2px 8px;font-size:11px}.QGSMwW_toggleBtnActive{background:var(--primary,#10b981);color:var(--primary-foreground,#fff);opacity:1}.QGSMwW_rows{line-height:1.55;overflow-x:auto}.QGSMwW_row{border-left:3px solid #0000;align-items:stretch;min-width:max-content;display:flex}.QGSMwW_rowKept{background:#10b98121;border-left-color:#10b981eb}.QGSMwW_rowDropped{opacity:.5}.QGSMwW_scoreGutter{border-right:1px solid var(--border,#7f7f7f29);font-variant-numeric:tabular-nums;user-select:none;flex-shrink:0;justify-content:flex-end;align-items:center;width:44px;padding-right:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;display:flex}.QGSMwW_lineNo{font-variant-numeric:tabular-nums;opacity:.55;user-select:none;flex-shrink:0;justify-content:flex-end;align-items:center;width:30px;padding-right:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;display:flex}.QGSMwW_lineText{white-space:pre;flex:1;padding-right:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}";
		const tagId$1 = "dsh-neartoken/SpotlightResultView.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId$1;
			tag.textContent = css$1;
			document.head.appendChild(tag);
		}
		var SpotlightResultView_module_css_default = {
			"row": "QGSMwW_row",
			"scoreGutter": "QGSMwW_scoreGutter",
			"headerRight": "QGSMwW_headerRight",
			"rowDropped": "QGSMwW_rowDropped",
			"lineText": "QGSMwW_lineText",
			"rows": "QGSMwW_rows",
			"toggleBtn": "QGSMwW_toggleBtn",
			"headerLeft": "QGSMwW_headerLeft",
			"header": "QGSMwW_header",
			"summaryText": "QGSMwW_summaryText",
			"rowKept": "QGSMwW_rowKept",
			"toggle": "QGSMwW_toggle",
			"toggleBtnActive": "QGSMwW_toggleBtnActive",
			"lineNo": "QGSMwW_lineNo",
			"root": "QGSMwW_root",
			"meta": "QGSMwW_meta",
			"toolBadge": "QGSMwW_toolBadge"
		};
		//#endregion
		//#region src/client/SpotlightResultView.tsx
		/**
		* Clean Spotlight score visualization for a toolcall result.
		*
		* Left gutter encodes line score via color depth; kept lines carry a full-line
		* tint and left accent bar. No legend footer by design.
		*/
		/**
		* Render one Spotlight-scored toolcall result with left score heatmap and
		* full-line adopted highlights.
		*/
		function SpotlightResultView({ trace, viewAllLabel = "全部行", viewKeptLabel = "仅采用" }) {
			const [keptOnly, setKeptOnly] = (0, react.useState)(false);
			const savedPct = trace.totalLines > 0 ? Math.round((trace.totalLines - trace.keptLines) / trace.totalLines * 100) : 0;
			const visible = keptOnly ? trace.lines.filter((line) => line.kept) : trace.lines;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: SpotlightResultView_module_css_default.root,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: SpotlightResultView_module_css_default.header,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: SpotlightResultView_module_css_default.headerLeft,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightResultView_module_css_default.toolBadge,
							children: trace.toolName
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightResultView_module_css_default.summaryText,
							title: trace.summary,
							children: trace.summary
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: SpotlightResultView_module_css_default.headerRight,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: SpotlightResultView_module_css_default.meta,
								children: [
									trace.keptLines,
									"/",
									trace.totalLines,
									" · -",
									savedPct,
									"%"
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: SpotlightResultView_module_css_default.meta,
								children: [
									trace.model,
									" · ",
									trace.thinking
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightResultView_module_css_default.toggle,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: keptOnly ? SpotlightResultView_module_css_default.toggleBtn : `${SpotlightResultView_module_css_default.toggleBtn} ${SpotlightResultView_module_css_default.toggleBtnActive}`,
									onClick: () => {
										setKeptOnly(false);
									},
									children: viewAllLabel
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: keptOnly ? `${SpotlightResultView_module_css_default.toggleBtn} ${SpotlightResultView_module_css_default.toggleBtnActive}` : SpotlightResultView_module_css_default.toggleBtn,
									onClick: () => {
										setKeptOnly(true);
									},
									children: viewKeptLabel
								})]
							})
						]
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: SpotlightResultView_module_css_default.rows,
					children: visible.map((line) => {
						const heat = line.heat ?? line.score ?? 0;
						const clamped = Math.max(0, Math.min(1, heat));
						const gutterStyle = {
							backgroundColor: `rgba(16, 185, 129, ${line.heat === null && line.score === null ? "0.000" : (.05 + Math.pow(clamped, 1.55) * .78).toFixed(3)})`,
							color: clamped >= .72 && line.heat !== null ? "#ffffff" : "inherit"
						};
						const label = line.heat === null ? "—" : `${String(Math.round(clamped * 100))}`;
						return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: line.kept ? `${SpotlightResultView_module_css_default.row} ${SpotlightResultView_module_css_default.rowKept}` : `${SpotlightResultView_module_css_default.row} ${SpotlightResultView_module_css_default.rowDropped}`,
							title: line.score === null ? `why: ${line.why}` : `heat ${Math.round(clamped * 100)}% · raw ${line.score.toFixed(4)} · why ${line.why}`,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: SpotlightResultView_module_css_default.scoreGutter,
									style: gutterStyle,
									children: label
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: SpotlightResultView_module_css_default.lineNo,
									children: line.no
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: SpotlightResultView_module_css_default.lineText,
									children: line.text
								})
							]
						}, line.no);
					})
				})]
			});
		}
		//#endregion
		//#region \0dsh-css:src/client/SpotlightSidebarPanel.module.css.mjs
		const css = ".s0EZfG_panel{height:100%;min-height:0;color:var(--dsw-alias-label-primary,var(--foreground,inherit));background:var(--dsw-alias-bg-module-platform,transparent);-webkit-font-smoothing:antialiased;flex-direction:column;font-size:12px;display:flex;position:relative}.s0EZfG_toolbar{border-bottom:1px solid var(--dsw-alias-border-l2,#7f7f7f29);box-sizing:border-box;flex:none;justify-content:space-between;align-items:center;gap:8px;height:38px;padding:0 12px;display:flex}.s0EZfG_toolbarLeft{flex:auto;align-items:center;gap:7px;min-width:0;display:flex}.s0EZfG_backBtn{color:var(--dsw-alias-label-primary,inherit);cursor:pointer;background:#7f7f7f1a;border:0;border-radius:5px;flex-shrink:0;padding:3px 7px;font-size:11.5px;line-height:16px}.s0EZfG_backBtn:hover{background:#7f7f7f2e}.s0EZfG_toolbarTitle{color:var(--dsw-alias-label-primary,inherit);text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500;overflow:hidden}.s0EZfG_countPill{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#7f7f7fd9);background:#7f7f7f1f;border-radius:999px;flex-shrink:0;padding:0 5px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;line-height:16px}.s0EZfG_toolbarRight{flex-shrink:0;align-items:center;gap:6px;display:flex}.s0EZfG_latencyText{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#7f7f7fcc);flex-shrink:0;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px}.s0EZfG_segmented{background:#7f7f7f1a;border-radius:6px;gap:2px;padding:2px;display:inline-flex}.s0EZfG_segBtn{color:var(--dsw-alias-label-secondary,#7f7f7fd9);cursor:pointer;background:0 0;border:0;border-radius:4px;padding:2px 7px;font-size:11px;line-height:16px}.s0EZfG_segBtn:hover{color:var(--dsw-alias-label-primary,inherit)}.s0EZfG_segBtnActive{background:var(--dsw-alias-settings-card-fill,#ffffff24);color:var(--dsw-alias-label-primary,inherit);font-weight:500;box-shadow:0 1px 2px #00000014}.s0EZfG_viewportList{box-sizing:border-box;contain:strict;flex:auto;min-height:0;position:relative;overflow:hidden auto}.s0EZfG_viewportDetail{box-sizing:border-box;contain:strict;flex:auto;min-height:0;position:relative;overflow:auto}.s0EZfG_empty{text-align:center;height:100%;color:var(--dsw-alias-label-secondary,#7f7f7fc7);justify-content:center;align-items:center;padding:24px 16px;font-size:12px;display:flex}.s0EZfG_diagError{color:#ef4444;margin-top:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px}.s0EZfG_diagMuted{opacity:.72;margin-top:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px}.s0EZfG_listCanvas{box-sizing:border-box;width:100%;position:relative}.s0EZfG_listSlice{will-change:transform;position:absolute;top:0;left:0;right:0}.s0EZfG_detailCanvas{box-sizing:border-box;width:max-content;min-width:100%}.s0EZfG_detailSlice{align-items:flex-start;display:flex}.s0EZfG_detailGutter{z-index:1;background:var(--dsw-alias-bg-module-platform,var(--background,#14161a));border-right:1px solid var(--dsw-alias-border-l2,#7f7f7f24);box-sizing:border-box;flex-shrink:0;width:84px;position:sticky;left:0}.s0EZfG_detailCode{flex:1 0 auto;min-width:0}.s0EZfG_cardHeader{border-top:1px solid var(--dsw-alias-border-l2,#7f7f7f29);border-bottom:1px solid var(--dsw-alias-border-l2,#7f7f7f1f);background:var(--dsw-alias-settings-card-fill,#7f7f7f0f);cursor:pointer;user-select:none;box-sizing:border-box;justify-content:space-between;align-items:center;gap:8px;width:100%;height:36px;padding:0 12px;display:flex}.s0EZfG_cardHeader:hover{background:#7f7f7f1f}.s0EZfG_cardHeaderLeft{flex:auto;align-items:center;gap:6px;min-width:0;display:flex}.s0EZfG_toolBadge{color:var(--dsw-alias-label-primary,inherit);background:#7f7f7f24;border-radius:4px;flex-shrink:0;padding:1px 5px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;font-weight:500;line-height:16px}.s0EZfG_stepBadge{color:#10b981f2;background:#10b98124;border-radius:4px;flex-shrink:0;padding:0 5px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10px;line-height:16px}.s0EZfG_summary{text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary,inherit);opacity:.9;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px;overflow:hidden}.s0EZfG_cardHeaderRight{flex-shrink:0;align-items:center;gap:7px;display:flex}.s0EZfG_savedBadge{color:#10b981f2;font-variant-numeric:tabular-nums;background:#10b9811f;border-radius:4px;flex-shrink:0;padding:0 5px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10px;line-height:16px}.s0EZfG_cardStats{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#7f7f7fcc);font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px}.s0EZfG_chevron{color:var(--dsw-alias-label-secondary,#7f7f7fa6);font-size:13px;line-height:1}.s0EZfG_listLineRow{box-sizing:border-box;grid-template-columns:30px 36px minmax(0,1fr);align-items:stretch;height:21px;display:grid}.s0EZfG_listLineKept{background:#10b98116;box-shadow:inset 2px 0 #10b981e6}.s0EZfG_gutterRow{box-sizing:border-box;user-select:none;grid-template-columns:30px 18px 35px;align-items:stretch;height:21px;display:grid}.s0EZfG_gutterKept{background:#10b98116;box-shadow:inset 2px 0 #10b981e6}.s0EZfG_gutterDropped{color:var(--dsw-alias-label-secondary,#7f7f7f80)}.s0EZfG_codeRow{white-space:pre;box-sizing:border-box;height:21px;color:var(--dsw-alias-label-primary,inherit);padding:0 14px 0 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11.5px;line-height:21px}.s0EZfG_codeKept{background:#10b98116}.s0EZfG_codeDropped{color:var(--dsw-alias-label-secondary,#7f7f7f80)}.s0EZfG_scoreCell{text-align:right;font-variant-numeric:tabular-nums;user-select:none;box-sizing:border-box;padding-right:5px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10px;line-height:21px}.s0EZfG_whyCell{text-align:center;color:var(--dsw-alias-label-secondary,#7f7f7fb8);user-select:none;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10px;line-height:21px}.s0EZfG_lineNo{text-align:right;border-right:1px solid var(--dsw-alias-border-l2,#7f7f7f24);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#7f7f7f99);user-select:none;box-sizing:border-box;padding-right:7px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;line-height:21px}.s0EZfG_detailLineNo{text-align:right;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#7f7f7f99);user-select:none;box-sizing:border-box;padding-right:7px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;line-height:21px}.s0EZfG_listLineText{white-space:pre;text-overflow:ellipsis;color:var(--dsw-alias-label-primary,inherit);padding:0 12px 0 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11.5px;line-height:21px;display:block;overflow:hidden}.s0EZfG_foldRow{height:20px;color:var(--dsw-alias-label-secondary,#7f7f7fa6);cursor:pointer;user-select:none;box-sizing:border-box;text-overflow:ellipsis;white-space:nowrap;background:#7f7f7f09;width:100%;padding:0 12px 0 76px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:10.5px;line-height:20px;overflow:hidden}.s0EZfG_foldRow:hover{color:var(--dsw-alias-label-primary,inherit);background:#7f7f7f17}.s0EZfG_cardSpacer{height:8px}.s0EZfG_jumpBottom{z-index:4;border:1px solid var(--dsw-alias-border-l2,#7f7f7f4d);background:var(--dsw-alias-settings-card-fill,#181b20eb);color:var(--dsw-alias-label-primary,inherit);cursor:pointer;border-radius:999px;padding:4px 11px;font-size:11px;font-weight:500;position:absolute;bottom:14px;right:14px;box-shadow:0 4px 14px #0000002e}";
		const tagId = "dsh-neartoken/SpotlightSidebarPanel.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-neartoken";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var SpotlightSidebarPanel_module_css_default = {
			"cardHeaderLeft": "s0EZfG_cardHeaderLeft",
			"jumpBottom": "s0EZfG_jumpBottom",
			"whyCell": "s0EZfG_whyCell",
			"segBtnActive": "s0EZfG_segBtnActive",
			"cardHeader": "s0EZfG_cardHeader",
			"segmented": "s0EZfG_segmented",
			"countPill": "s0EZfG_countPill",
			"listCanvas": "s0EZfG_listCanvas",
			"detailGutter": "s0EZfG_detailGutter",
			"toolBadge": "s0EZfG_toolBadge",
			"toolbarLeft": "s0EZfG_toolbarLeft",
			"cardHeaderRight": "s0EZfG_cardHeaderRight",
			"chevron": "s0EZfG_chevron",
			"listLineRow": "s0EZfG_listLineRow",
			"codeRow": "s0EZfG_codeRow",
			"codeDropped": "s0EZfG_codeDropped",
			"cardStats": "s0EZfG_cardStats",
			"gutterRow": "s0EZfG_gutterRow",
			"codeKept": "s0EZfG_codeKept",
			"listLineKept": "s0EZfG_listLineKept",
			"lineNo": "s0EZfG_lineNo",
			"stepBadge": "s0EZfG_stepBadge",
			"scoreCell": "s0EZfG_scoreCell",
			"viewportDetail": "s0EZfG_viewportDetail",
			"segBtn": "s0EZfG_segBtn",
			"summary": "s0EZfG_summary",
			"empty": "s0EZfG_empty",
			"savedBadge": "s0EZfG_savedBadge",
			"panel": "s0EZfG_panel",
			"listLineText": "s0EZfG_listLineText",
			"toolbarTitle": "s0EZfG_toolbarTitle",
			"backBtn": "s0EZfG_backBtn",
			"latencyText": "s0EZfG_latencyText",
			"diagError": "s0EZfG_diagError",
			"diagMuted": "s0EZfG_diagMuted",
			"toolbarRight": "s0EZfG_toolbarRight",
			"toolbar": "s0EZfG_toolbar",
			"detailCanvas": "s0EZfG_detailCanvas",
			"viewportList": "s0EZfG_viewportList",
			"listSlice": "s0EZfG_listSlice",
			"detailSlice": "s0EZfG_detailSlice",
			"detailCode": "s0EZfG_detailCode",
			"gutterDropped": "s0EZfG_gutterDropped",
			"detailLineNo": "s0EZfG_detailLineNo",
			"foldRow": "s0EZfG_foldRow",
			"cardSpacer": "s0EZfG_cardSpacer",
			"gutterKept": "s0EZfG_gutterKept"
		};
		//#endregion
		//#region src/client/SpotlightSidebarPanel.tsx
		/**
		* Independent Right-Sidebar Spotlight panel optimized for smooth 60/120fps scrolling:
		* - Level-1 consumes lightweight pre-folded summaries via incremental `afterSeq`
		*   polling and renders a single GPU-translated slice with 0 sticky layers.
		* - Level-2 fetches the full trace lazily by `callId` (with LRU cache) and uses a
		*   2-column split with ONLY 1 sticky gutter layer total for horizontal scroll.
		* - Hysteresis window bucketing cuts React commits during scroll by >10x, cached
		*   viewport dimensions eliminate scroll-time forced reflows, and long lines are
		*   display-capped to protect browser text shaping.
		*/
		const HEADER_HEIGHT = 36;
		const LINE_HEIGHT = 21;
		const FOLD_HEIGHT = 20;
		const SPACER_HEIGHT = 8;
		const BUFFER_ROWS = 24;
		const RECOMPUTE_MARGIN = 8;
		const POLL_MS = 1500;
		const STICKY_BOTTOM_PX = 48;
		const MAX_CLIENT_TRACES = 100;
		const MAX_DETAIL_CACHE = 12;
		const DETAIL_LINE_MAX_CHARS = 1200;
		const REASON_LABELS = {
			a: "得分命中",
			s: "结构保留",
			n: "意图点名",
			c: "邻域上下文",
			r: "已见去重",
			f: "结构折叠",
			b: "预算省略",
			"-": "未标记"
		};
		/** Precomputed frozen heatmap styles (0..100%) to avoid per-row allocations during scroll. */
		const HEAT_STYLES = Array.from({ length: 101 }, (_, pct) => {
			const heat = pct / 100;
			const alpha = (.06 + Math.pow(heat, 1.5) * .72).toFixed(3);
			return [String(pct), {
				backgroundColor: `rgba(16, 185, 129, ${alpha})`,
				color: heat >= .78 ? "#ffffff" : "var(--dsw-alias-label-primary, inherit)"
			}];
		});
		const DROPPED_HEAT_STYLES = Array.from({ length: 101 }, (_, pct) => {
			const heat = pct / 100;
			const alpha = (.03 + Math.pow(heat, 1.5) * .34).toFixed(3);
			return [String(pct), {
				backgroundColor: `rgba(16, 185, 129, ${alpha})`,
				color: "var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.6))"
			}];
		});
		function formatLatency(ms) {
			if (!Number.isFinite(ms) || ms <= 0) return "0ms";
			if (ms >= 1e3) return `${(ms / 1e3).toFixed(2)}s`;
			return `${String(Math.round(ms))}ms`;
		}
		function formatSavedTokens(tokens) {
			if (!Number.isFinite(tokens) || tokens <= 0) return "";
			if (tokens >= 1e3) return `-${(tokens / 1e3).toFixed(1)}k`;
			return `-${String(Math.round(tokens))}`;
		}
		function formatDetailLine(text) {
			if (text.length <= DETAIL_LINE_MAX_CHARS) return text;
			return `${text.slice(0, DETAIL_LINE_MAX_CHARS)} … [+${String(text.length - DETAIL_LINE_MAX_CHARS)} chars]`;
		}
		function heatCellProps(line, muted = false) {
			if (line.heat === null || !Number.isFinite(line.heat)) return ["·", void 0];
			const pct = Math.max(0, Math.min(100, Math.round(line.heat * 100)));
			return (muted ? DROPPED_HEAT_STYLES : HEAT_STYLES)[pct];
		}
		function buildLineTooltip(line) {
			const reasonLabel = REASON_LABELS[line.why] ?? line.why;
			if (line.score !== null && Number.isFinite(line.score)) {
				const heatPct = line.heat !== null && Number.isFinite(line.heat) ? Math.max(0, Math.min(100, Math.round(line.heat * 100))) : 0;
				return `热度 ${String(heatPct)}% · 原始分 ${line.score.toFixed(4)} · ${reasonLabel} (${line.why})`;
			}
			return `${reasonLabel} (${line.why})`;
		}
		function setLazyLineTooltip(event, line) {
			if (event.currentTarget.title === "") event.currentTarget.title = buildLineTooltip(line);
		}
		function findStartIndex(offsets, heights, scrollTop) {
			let lo = 0;
			let hi = offsets.length - 1;
			let ans = 0;
			while (lo <= hi) {
				const mid = lo + hi >> 1;
				if ((offsets[mid] ?? 0) + (heights[mid] ?? 0) >= scrollTop) {
					ans = mid;
					hi = mid - 1;
				} else lo = mid + 1;
			}
			return ans;
		}
		function computeVisibleBounds(offsets, heights, scrollTop, viewportHeight) {
			const len = offsets.length;
			if (len === 0) return [0, 0];
			const visStart = findStartIndex(offsets, heights, scrollTop);
			let visEnd = visStart;
			const limitY = scrollTop + viewportHeight;
			while (visEnd < len && (offsets[visEnd] ?? 0) <= limitY) visEnd++;
			return [visStart, visEnd];
		}
		function computeDetailVisibleBounds(len, scrollTop, viewportHeight) {
			if (len === 0) return [0, 0];
			return [Math.max(0, Math.min(len - 1, Math.floor(scrollTop / LINE_HEIGHT))), Math.min(len, Math.ceil((scrollTop + viewportHeight) / LINE_HEIGHT) + 1)];
		}
		/** Apply hysteresis so scrolling stays native without re-rendering React every single row. */
		function nextWindowRange(prev, visStart, visEnd, len, force) {
			if (len === 0) return prev[0] === 0 && prev[1] === 0 ? prev : [0, 0];
			if (!force) {
				const [curStart, curEnd] = prev;
				const needStart = Math.max(0, visStart - RECOMPUTE_MARGIN);
				const needEnd = Math.min(len, visEnd + RECOMPUTE_MARGIN);
				if (curStart < curEnd && curStart <= needStart && curEnd >= needEnd && curEnd <= len) return prev;
			}
			const nextStart = Math.max(0, visStart - BUFFER_ROWS);
			const nextEnd = Math.min(len, visEnd + BUFFER_ROWS);
			return prev[0] === nextStart && prev[1] === nextEnd ? prev : [nextStart, nextEnd];
		}
		/** Merge incremental trace summaries while preserving object identity for unchanged cards. */
		function mergeSummaries(prev, incoming, incremental) {
			if (!incremental) {
				if (prev.length === 0) return incoming;
				const byId = /* @__PURE__ */ new Map();
				for (const item of prev) byId.set(item.callId, item);
				let changed = incoming.length !== prev.length;
				const next = incoming.map((item, idx) => {
					const existing = byId.get(item.callId);
					if (existing !== void 0 && existing.seq === item.seq) {
						if (prev[idx] !== existing) changed = true;
						return existing;
					}
					changed = true;
					return item;
				});
				return changed ? next : prev;
			}
			if (incoming.length === 0) return prev;
			const incomingIds = new Set(incoming.map((item) => item.callId));
			const merged = [...prev.filter((item) => !incomingIds.has(item.callId)), ...incoming];
			return merged.length > MAX_CLIENT_TRACES ? merged.slice(-100) : merged;
		}
		/** Lightweight Level-1 line row: 4 DOM nodes, CSS Grid, 0 sticky layers. */
		const ListLineRow = (0, react.memo)(function ListLineRow({ line }) {
			const [heatText, scoreStyle] = heatCellProps(line, false);
			const handleMouseEnter = (0, react.useCallback)((event) => {
				setLazyLineTooltip(event, line);
			}, [line]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: line.kept ? `${SpotlightSidebarPanel_module_css_default.listLineRow} ${SpotlightSidebarPanel_module_css_default.listLineKept}` : SpotlightSidebarPanel_module_css_default.listLineRow,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.scoreCell,
						style: scoreStyle,
						onMouseEnter: handleMouseEnter,
						children: heatText
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.lineNo,
						onMouseEnter: handleMouseEnter,
						children: line.no
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.listLineText,
						children: line.text
					})
				]
			});
		});
		const TraceHeaderRow = (0, react.memo)(function TraceHeaderRow({ trace, onOpen }) {
			const savedLabel = formatSavedTokens(trace.savedTokens);
			const visibleSteps = trace.steps.filter((step) => step !== "none");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				role: "button",
				tabIndex: 0,
				className: SpotlightSidebarPanel_module_css_default.cardHeader,
				title: `${trace.model} · ${trace.thinking} · ${visibleSteps.join(" + ") || "none"} · 点击查看完整`,
				onClick: () => {
					onOpen(trace.callId);
				},
				onKeyDown: (event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						onOpen(trace.callId);
					}
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: SpotlightSidebarPanel_module_css_default.cardHeaderLeft,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightSidebarPanel_module_css_default.toolBadge,
							children: trace.toolName
						}),
						visibleSteps.slice(0, 2).map((step) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightSidebarPanel_module_css_default.stepBadge,
							children: step
						}, step)),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightSidebarPanel_module_css_default.summary,
							children: trace.summary
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: SpotlightSidebarPanel_module_css_default.cardHeaderRight,
					children: [
						savedLabel !== "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: SpotlightSidebarPanel_module_css_default.savedBadge,
							children: [savedLabel, " tok"]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: SpotlightSidebarPanel_module_css_default.cardStats,
							children: [
								trace.keptLines,
								"/",
								trace.totalLines
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightSidebarPanel_module_css_default.latencyText,
							children: formatLatency(trace.latencyMs)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: SpotlightSidebarPanel_module_css_default.chevron,
							"aria-hidden": "true",
							children: "›"
						})
					]
				})]
			});
		});
		const FoldDividerRow = (0, react.memo)(function FoldDividerRow({ traceId, count, fromNo, toNo, onOpen }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				role: "button",
				tabIndex: 0,
				className: SpotlightSidebarPanel_module_css_default.foldRow,
				title: `点击展开第 ${String(fromNo)}-${String(toNo)} 行`,
				onClick: () => {
					onOpen(traceId);
				},
				onKeyDown: (event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						onOpen(traceId);
					}
				},
				children: [
					"⋯ ",
					count,
					" 行 (",
					fromNo,
					"–",
					toNo,
					")"
				]
			});
		});
		const DetailGutterRow = (0, react.memo)(function DetailGutterRow({ line }) {
			const [heatText, scoreStyle] = heatCellProps(line, !line.kept);
			const handleMouseEnter = (0, react.useCallback)((event) => {
				setLazyLineTooltip(event, line);
			}, [line]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: line.kept ? `${SpotlightSidebarPanel_module_css_default.gutterRow} ${SpotlightSidebarPanel_module_css_default.gutterKept}` : `${SpotlightSidebarPanel_module_css_default.gutterRow} ${SpotlightSidebarPanel_module_css_default.gutterDropped}`,
				onMouseEnter: handleMouseEnter,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.scoreCell,
						style: scoreStyle,
						children: heatText
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.whyCell,
						children: line.why
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: SpotlightSidebarPanel_module_css_default.detailLineNo,
						children: line.no
					})
				]
			});
		});
		const DetailCodeRow = (0, react.memo)(function DetailCodeRow({ line }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: line.kept ? `${SpotlightSidebarPanel_module_css_default.codeRow} ${SpotlightSidebarPanel_module_css_default.codeKept}` : `${SpotlightSidebarPanel_module_css_default.codeRow} ${SpotlightSidebarPanel_module_css_default.codeDropped}`,
				children: formatDetailLine(line.text)
			});
		});
		function makeSpotlightSidebarPanel(api) {
			return (0, react.memo)(function SpotlightSidebarPanel(props) {
				const sessionId = props.sessionId;
				const [scopeAll, setScopeAll] = (0, react.useState)(sessionId === void 0);
				const [keptOnly, setKeptOnly] = (0, react.useState)(false);
				const [selectedCallId, setSelectedCallId] = (0, react.useState)(void 0);
				const [summaries, setSummaries] = (0, react.useState)([]);
				const [diag, setDiag] = (0, react.useState)(void 0);
				const [detailTrace, setDetailTrace] = (0, react.useState)(void 0);
				const [detailLoading, setDetailLoading] = (0, react.useState)(false);
				const [range, setRange] = (0, react.useState)([0, 0]);
				const [hasUnseenBelow, setHasUnseenBelow] = (0, react.useState)(false);
				const panelRef = (0, react.useRef)(null);
				const viewportRef = (0, react.useRef)(null);
				const versionRef = (0, react.useRef)(void 0);
				const afterSeqRef = (0, react.useRef)(0);
				const isVisibleRef = (0, react.useRef)(true);
				const pinnedToBottomRef = (0, react.useRef)(true);
				const prevCountRef = (0, react.useRef)(0);
				const rafRef = (0, react.useRef)(void 0);
				const viewportHeightRef = (0, react.useRef)(600);
				const totalHeightRef = (0, react.useRef)(0);
				const lastScrollTopRef = (0, react.useRef)(-1);
				const offsetsRef = (0, react.useRef)([]);
				const heightsRef = (0, react.useRef)([]);
				const detailLenRef = (0, react.useRef)(0);
				const inDetailRef = (0, react.useRef)(false);
				const detailCacheRef = (0, react.useRef)(/* @__PURE__ */ new Map());
				const activeSessionFilter = scopeAll ? void 0 : sessionId;
				(0, react.useEffect)(() => {
					versionRef.current = void 0;
					afterSeqRef.current = 0;
					pinnedToBottomRef.current = true;
					prevCountRef.current = 0;
					setSelectedCallId(void 0);
					setDetailTrace(void 0);
					setSummaries([]);
				}, [activeSessionFilter]);
				const pullRef = (0, react.useRef)(async () => {});
				(0, react.useEffect)(() => {
					let alive = true;
					const pull = async () => {
						if (typeof document !== "undefined" && document.hidden) return;
						if (!isVisibleRef.current) return;
						try {
							const res = await api.spotlightRecentTraces({
								sessionId: activeSessionFilter,
								version: versionRef.current,
								afterSeq: afterSeqRef.current > 0 ? afterSeqRef.current : void 0
							});
							if (!alive) return;
							versionRef.current = res.version;
							if (!res.unchanged) {
								if (res.traces !== void 0) {
									const incoming = res.traces;
									let maxSeq = res.incremental ? afterSeqRef.current : 0;
									for (let i = 0; i < incoming.length; i++) {
										const seq = incoming[i].seq;
										if (seq > maxSeq) maxSeq = seq;
									}
									afterSeqRef.current = maxSeq;
									setSummaries((prev) => mergeSummaries(prev, incoming, res.incremental === true));
								}
								if (res.diag !== void 0) setDiag(res.diag);
							}
						} catch {}
					};
					pullRef.current = pull;
					pull();
					const timer = setInterval(() => {
						pull();
					}, POLL_MS);
					return () => {
						alive = false;
						clearInterval(timer);
					};
				}, [activeSessionFilter]);
				(0, react.useEffect)(() => {
					const el = panelRef.current;
					if (el === null || typeof IntersectionObserver === "undefined") return;
					const io = new IntersectionObserver((entries) => {
						const visible = entries.some((entry) => entry.isIntersecting);
						const wasVisible = isVisibleRef.current;
						isVisibleRef.current = visible;
						if (visible && !wasVisible) pullRef.current();
					});
					io.observe(el);
					return () => {
						io.disconnect();
					};
				}, []);
				const selectedSummary = (0, react.useMemo)(() => selectedCallId === void 0 ? void 0 : summaries.find((t) => t.callId === selectedCallId), [summaries, selectedCallId]);
				(0, react.useEffect)(() => {
					if (selectedCallId === void 0) {
						setDetailTrace(void 0);
						setDetailLoading(false);
						return;
					}
					const cached = detailCacheRef.current.get(selectedCallId);
					if (cached !== void 0) {
						setDetailTrace(cached);
						setDetailLoading(false);
						return;
					}
					let alive = true;
					setDetailTrace(void 0);
					setDetailLoading(true);
					api.spotlightTrace(selectedCallId).then((trace) => {
						if (!alive) return;
						if (trace !== void 0) {
							const cache = detailCacheRef.current;
							if (cache.has(trace.callId)) cache.delete(trace.callId);
							cache.set(trace.callId, trace);
							while (cache.size > MAX_DETAIL_CACHE) {
								const oldest = cache.keys().next().value;
								if (oldest === void 0) break;
								cache.delete(oldest);
							}
							setDetailTrace(trace);
						}
						setDetailLoading(false);
					}).catch(() => {
						if (alive) setDetailLoading(false);
					});
					return () => {
						alive = false;
					};
				}, [selectedCallId]);
				const inDetail = selectedCallId !== void 0;
				const listLayout = (0, react.useMemo)(() => {
					if (inDetail) return {
						items: [],
						offsets: [],
						heights: [],
						totalHeight: 0
					};
					const flat = [];
					const offs = [];
					const hs = [];
					let y = 0;
					for (let tIdx = 0; tIdx < summaries.length; tIdx++) {
						const trace = summaries[tIdx];
						offs.push(y);
						hs.push(HEADER_HEIGHT);
						flat.push({
							kind: "header",
							key: `h:${trace.callId}`,
							height: HEADER_HEIGHT,
							trace
						});
						y += HEADER_HEIGHT;
						const rows = trace.rows;
						for (let i = 0; i < rows.length; i++) {
							const row = rows[i];
							if (row.kind === "fold") {
								offs.push(y);
								hs.push(FOLD_HEIGHT);
								flat.push({
									kind: "fold",
									key: `f:${trace.callId}:${String(row.fromNo)}-${String(row.toNo)}`,
									height: FOLD_HEIGHT,
									traceId: trace.callId,
									count: row.count,
									fromNo: row.fromNo,
									toNo: row.toNo
								});
								y += FOLD_HEIGHT;
							} else {
								offs.push(y);
								hs.push(LINE_HEIGHT);
								flat.push({
									kind: "line",
									key: `l:${trace.callId}:${String(row.line.no)}`,
									height: LINE_HEIGHT,
									line: row.line
								});
								y += LINE_HEIGHT;
							}
						}
						if (tIdx < summaries.length - 1) {
							offs.push(y);
							hs.push(SPACER_HEIGHT);
							flat.push({
								kind: "spacer",
								key: `s:${trace.callId}`,
								height: SPACER_HEIGHT
							});
							y += SPACER_HEIGHT;
						}
					}
					return {
						items: flat,
						offsets: offs,
						heights: hs,
						totalHeight: y
					};
				}, [summaries, inDetail]);
				const detailLines = (0, react.useMemo)(() => {
					if (!inDetail || detailTrace === void 0) return [];
					return keptOnly ? detailTrace.lines.filter((line) => line.kept) : detailTrace.lines;
				}, [
					inDetail,
					detailTrace,
					keptOnly
				]);
				const totalHeight = inDetail ? detailLines.length * LINE_HEIGHT : listLayout.totalHeight;
				inDetailRef.current = inDetail;
				offsetsRef.current = listLayout.offsets;
				heightsRef.current = listLayout.heights;
				detailLenRef.current = detailLines.length;
				totalHeightRef.current = totalHeight;
				const syncRange = (0, react.useCallback)((force = false) => {
					const el = viewportRef.current;
					if (el === null) return;
					const scrollTop = el.scrollTop;
					const vh = Math.max(120, viewportHeightRef.current);
					if (inDetailRef.current) {
						const len = detailLenRef.current;
						const [visStart, visEnd] = computeDetailVisibleBounds(len, scrollTop, vh);
						setRange((prev) => nextWindowRange(prev, visStart, visEnd, len, force));
					} else {
						const offsets = offsetsRef.current;
						const [visStart, visEnd] = computeVisibleBounds(offsets, heightsRef.current, scrollTop, vh);
						setRange((prev) => nextWindowRange(prev, visStart, visEnd, offsets.length, force));
					}
				}, []);
				(0, react.useEffect)(() => {
					lastScrollTopRef.current = -1;
					syncRange(true);
				}, [
					listLayout.items,
					detailLines,
					inDetail,
					syncRange
				]);
				(0, react.useEffect)(() => {
					const el = viewportRef.current;
					if (el === null) return;
					viewportHeightRef.current = Math.max(120, el.clientHeight);
					syncRange(true);
					if (typeof ResizeObserver === "undefined") return;
					const ro = new ResizeObserver((entries) => {
						const h = entries[0]?.contentRect.height ?? el.clientHeight;
						viewportHeightRef.current = Math.max(120, h);
						syncRange(true);
					});
					ro.observe(el);
					return () => {
						ro.disconnect();
					};
				}, [syncRange, inDetail]);
				(0, react.useEffect)(() => () => {
					if (rafRef.current !== void 0) cancelAnimationFrame(rafRef.current);
				}, []);
				const onScroll = (0, react.useCallback)(() => {
					if (rafRef.current !== void 0) return;
					rafRef.current = requestAnimationFrame(() => {
						rafRef.current = void 0;
						const el = viewportRef.current;
						if (el === null) return;
						const scrollTop = el.scrollTop;
						if (scrollTop === lastScrollTopRef.current) return;
						lastScrollTopRef.current = scrollTop;
						syncRange(false);
						if (inDetailRef.current) return;
						const nearBottom = totalHeightRef.current - (scrollTop + viewportHeightRef.current) <= STICKY_BOTTOM_PX;
						pinnedToBottomRef.current = nearBottom;
						if (nearBottom) setHasUnseenBelow(false);
					});
				}, [syncRange]);
				const openDetail = (0, react.useCallback)((callId) => {
					setSelectedCallId(callId);
					lastScrollTopRef.current = -1;
					if (viewportRef.current !== null) {
						viewportRef.current.scrollTop = 0;
						viewportRef.current.scrollLeft = 0;
					}
				}, []);
				const closeDetail = (0, react.useCallback)(() => {
					setSelectedCallId(void 0);
					pinnedToBottomRef.current = true;
					lastScrollTopRef.current = -1;
					requestAnimationFrame(() => {
						if (viewportRef.current !== null) {
							viewportRef.current.scrollTop = totalHeightRef.current;
							viewportRef.current.scrollLeft = 0;
							syncRange(true);
						}
					});
				}, [syncRange]);
				const scrollToBottom = (0, react.useCallback)(() => {
					const el = viewportRef.current;
					if (el === null) return;
					el.scrollTop = totalHeightRef.current;
					pinnedToBottomRef.current = true;
					setHasUnseenBelow(false);
					lastScrollTopRef.current = el.scrollTop;
					syncRange(true);
				}, [syncRange]);
				(0, react.useEffect)(() => {
					if (inDetail) return;
					if (viewportRef.current === null) return;
					const grew = summaries.length > prevCountRef.current;
					prevCountRef.current = summaries.length;
					if (!grew) return;
					if (pinnedToBottomRef.current) {
						requestAnimationFrame(() => {
							if (viewportRef.current !== null) {
								viewportRef.current.scrollTop = totalHeightRef.current;
								lastScrollTopRef.current = viewportRef.current.scrollTop;
								syncRange(true);
							}
						});
						setHasUnseenBelow(false);
					} else setHasUnseenBelow(true);
				}, [
					summaries.length,
					totalHeight,
					inDetail,
					syncRange
				]);
				if (inDetail) {
					const headerMeta = detailTrace ?? selectedSummary;
					const savedLabel = headerMeta === void 0 ? "" : formatSavedTokens(headerMeta.savedTokens);
					const startIdx = Math.min(range[0], detailLines.length);
					const endIdx = Math.min(range[1], detailLines.length);
					const visibleLines = detailLines.slice(startIdx, endIdx);
					const sliceTop = startIdx * LINE_HEIGHT;
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						ref: panelRef,
						className: SpotlightSidebarPanel_module_css_default.panel,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: SpotlightSidebarPanel_module_css_default.toolbar,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightSidebarPanel_module_css_default.toolbarLeft,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: SpotlightSidebarPanel_module_css_default.backBtn,
									onClick: closeDetail,
									children: "← 返回"
								}), headerMeta === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: SpotlightSidebarPanel_module_css_default.toolBadge,
									children: headerMeta.toolName
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: SpotlightSidebarPanel_module_css_default.toolbarTitle,
									title: headerMeta.summary,
									children: headerMeta.summary
								})] })]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightSidebarPanel_module_css_default.toolbarRight,
								children: [
									savedLabel !== "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: SpotlightSidebarPanel_module_css_default.savedBadge,
										children: [savedLabel, " tok"]
									}) : null,
									headerMeta === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: SpotlightSidebarPanel_module_css_default.cardStats,
										children: [
											headerMeta.keptLines,
											"/",
											headerMeta.totalLines
										]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: SpotlightSidebarPanel_module_css_default.latencyText,
										children: formatLatency(headerMeta.latencyMs)
									})] }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: SpotlightSidebarPanel_module_css_default.segmented,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: !keptOnly ? `${SpotlightSidebarPanel_module_css_default.segBtn} ${SpotlightSidebarPanel_module_css_default.segBtnActive}` : SpotlightSidebarPanel_module_css_default.segBtn,
											onClick: () => {
												setKeptOnly(false);
											},
											children: "全部"
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: keptOnly ? `${SpotlightSidebarPanel_module_css_default.segBtn} ${SpotlightSidebarPanel_module_css_default.segBtnActive}` : SpotlightSidebarPanel_module_css_default.segBtn,
											onClick: () => {
												setKeptOnly(true);
											},
											children: "采用"
										})]
									})
								]
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							ref: viewportRef,
							className: SpotlightSidebarPanel_module_css_default.viewportDetail,
							onScroll,
							children: detailLoading && detailTrace === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: SpotlightSidebarPanel_module_css_default.empty,
								children: "加载完整行记录…"
							}) : detailTrace === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: SpotlightSidebarPanel_module_css_default.empty,
								children: "未找到该次调用的详细记录"
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightSidebarPanel_module_css_default.detailCanvas,
								style: { height: `${String(totalHeight)}px` },
								children: [sliceTop > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									style: { height: `${String(sliceTop)}px` },
									"aria-hidden": "true"
								}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: SpotlightSidebarPanel_module_css_default.detailSlice,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: SpotlightSidebarPanel_module_css_default.detailGutter,
										children: visibleLines.map((line) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DetailGutterRow, { line }, `g:${String(line.no)}`))
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: SpotlightSidebarPanel_module_css_default.detailCode,
										children: visibleLines.map((line) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DetailCodeRow, { line }, `c:${String(line.no)}`))
									})]
								})]
							})
						})]
					});
				}
				const latestTrace = summaries.at(-1);
				const startIdx = Math.min(range[0], listLayout.items.length);
				const endIdx = Math.min(range[1], listLayout.items.length);
				const visibleItems = listLayout.items.slice(startIdx, endIdx);
				const sliceTop = listLayout.offsets[startIdx] ?? 0;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					ref: panelRef,
					className: SpotlightSidebarPanel_module_css_default.panel,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: SpotlightSidebarPanel_module_css_default.toolbar,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightSidebarPanel_module_css_default.toolbarLeft,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: SpotlightSidebarPanel_module_css_default.toolbarTitle,
									children: "Spotlight"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: SpotlightSidebarPanel_module_css_default.countPill,
									children: summaries.length
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: SpotlightSidebarPanel_module_css_default.toolbarRight,
								children: [latestTrace === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: SpotlightSidebarPanel_module_css_default.latencyText,
									title: "最近一次 Spotlight 耗时",
									children: formatLatency(latestTrace.latencyMs)
								}), sessionId === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: SpotlightSidebarPanel_module_css_default.segmented,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: !scopeAll ? `${SpotlightSidebarPanel_module_css_default.segBtn} ${SpotlightSidebarPanel_module_css_default.segBtnActive}` : SpotlightSidebarPanel_module_css_default.segBtn,
										onClick: () => {
											setScopeAll(false);
										},
										children: "本会话"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: scopeAll ? `${SpotlightSidebarPanel_module_css_default.segBtn} ${SpotlightSidebarPanel_module_css_default.segBtnActive}` : SpotlightSidebarPanel_module_css_default.segBtn,
										onClick: () => {
											setScopeAll(true);
										},
										children: "全部"
									})]
								})]
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							ref: viewportRef,
							className: SpotlightSidebarPanel_module_css_default.viewportList,
							onScroll,
							children: summaries.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: SpotlightSidebarPanel_module_css_default.empty,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: "等待 spotlight 工具调用…" }), diag?.lastError !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: SpotlightSidebarPanel_module_css_default.diagError,
									children: [
										diag.lastTool ?? "spotlight",
										": ",
										diag.lastError
									]
								}) : diag !== void 0 && diag.seenCalls > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: SpotlightSidebarPanel_module_css_default.diagMuted,
									children: [
										"已观测 ",
										diag.seenCalls,
										" 次调用",
										diag.lastSkipReason === void 0 ? "" : ` · 最近跳过: ${diag.lastTool ?? ""} (${diag.lastSkipReason})`
									]
								}) : null] })
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: SpotlightSidebarPanel_module_css_default.listCanvas,
								style: { height: `${String(totalHeight)}px` },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: SpotlightSidebarPanel_module_css_default.listSlice,
									style: { transform: `translate3d(0, ${String(sliceTop)}px, 0)` },
									children: visibleItems.map((item) => {
										if (item.kind === "spacer") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { className: SpotlightSidebarPanel_module_css_default.cardSpacer }, item.key);
										if (item.kind === "header") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TraceHeaderRow, {
											trace: item.trace,
											onOpen: openDetail
										}, item.key);
										if (item.kind === "fold") return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(FoldDividerRow, {
											traceId: item.traceId,
											count: item.count,
											fromNo: item.fromNo,
											toNo: item.toNo,
											onOpen: openDetail
										}, item.key);
										return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ListLineRow, { line: item.line }, item.key);
									})
								})
							})
						}),
						hasUnseenBelow ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: SpotlightSidebarPanel_module_css_default.jumpBottom,
							onClick: scrollToBottom,
							children: "↓ 最新"
						}) : null
					]
				});
			});
		}
		//#endregion
		//#region src/client/unified-model.ts
		/**
		* Read the shared picker from the module table.
		* @returns the module, or undefined when the profile does not serve it.
		*/
		async function loadSharedPicker() {
			try {
				const loaded = require("dsh-unified-model");
				/** Some interop paths hand a CJS namespace back under `default`. */
				const candidate = typeof loaded.ModelSelect === "function" ? loaded : loaded.default;
				if (candidate === void 0 || typeof candidate.ModelSelect !== "function" || typeof candidate.ExtraMenu !== "function" || typeof candidate.config?.composer !== "function") return void 0;
				return candidate;
			} catch {
				/** Not served by this profile: the shipped menu stays the model surface. */
				return;
			}
		}
		//#endregion
		//#region src/client/index.ts
		const SPOTLIGHT_TAB_ID = "dsh-neartoken:spotlight";
		const SPOTLIGHT_TAB_KIND = "spotlight";
		/**
		* Required services: the slot registry, the locale dictionaries, and the
		* conversation surface the masked-text rule hooks into. The model directory joins
		* through `ctx.inject` below, because a composition without it still serves the
		* settings page.
		*/
		const inject = [
			"slots",
			"locale",
			"uiConversation"
		];
		/**
		* Client plugin body: register the dictionaries, add the NearToken settings page,
		* then draw the group level either through the optional shared picker or through
		* the shipped model menu's extension points.
		* @param ctx - client root context.
		* @returns a promise settling once the optional picker has been resolved.
		*/
		async function apply(ctx) {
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
			const SpotlightSidebarPanel = makeSpotlightSidebarPanel(api);
			let showSpotlightSidebar = false;
			let tabRegistry;
			let disposeSpotlightTab;
			let disposeSpotlightBody;
			const syncSpotlightSidebar = () => {
				const shouldMount = showSpotlightSidebar && tabRegistry !== void 0;
				if (shouldMount && disposeSpotlightTab === void 0) {
					disposeSpotlightTab = tabRegistry.register({
						id: SPOTLIGHT_TAB_ID,
						kind: SPOTLIGHT_TAB_KIND,
						title: () => t("spotlight.sidebarTitle"),
						guide: [{
							id: "spotlight",
							order: 45,
							title: () => t("spotlight.sidebarTitle"),
							description: () => t("spotlight.sidebarDesc"),
							icon: _deepseek_ai_dsh_client_ui_primitives.IconSparkleRegular
						}]
					});
					disposeSpotlightBody = ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
						name: "sidebar.right.pane.tab",
						key: SPOTLIGHT_TAB_ID,
						locale: NS,
						inject: (sessionId) => ({ sessionId })
					}, SpotlightSidebarPanel));
				} else if (!shouldMount && disposeSpotlightTab !== void 0) {
					disposeSpotlightBody?.();
					disposeSpotlightBody = void 0;
					disposeSpotlightTab();
					disposeSpotlightTab = void 0;
				}
			};
			ctx.inject(["sidebarRightTabs"], (scope) => {
				tabRegistry = scope.sidebarRightTabs;
				syncSpotlightSidebar();
				scope.effect(() => () => {
					tabRegistry = void 0;
					syncSpotlightSidebar();
				}, "ui-neartoken-provider: spotlight right-sidebar release");
			});
			const unsubscribeSpotlight = subscribeSpotlightState((state) => {
				showSpotlightSidebar = state.showVisualization;
				syncSpotlightSidebar();
			});
			api.spotlight().catch(() => void 0);
			ctx.effect(() => () => {
				unsubscribeSpotlight();
				disposeSpotlightBody?.();
				disposeSpotlightBody = void 0;
				disposeSpotlightTab?.();
				disposeSpotlightTab = void 0;
			}, "ui-neartoken-provider: spotlight right-sidebar");
			const shared = await loadSharedPicker();
			ctx.inject(["slots", "modelDirectories"], (scope) => {
				registerBillingDock(scope, api, t);
				if (shared === void 0) registerMenuLevel(scope, api);
				else registerSharedSeat(scope, api, shared);
			});
		}
		/**
		* Replace the composer's model seat with the shared picker.
		* @param scope - context carrying the slot registry and the model directories.
		* @param api - the NearToken Host API.
		* @param shared - the optional picker module read from the module table.
		*/
		function registerSharedSeat(scope, api, shared) {
			scope.slots.inject("conversation.input.model", () => {
				const release = scope.slots.register({
					name: "conversation.input.model",
					priority: -100,
					locale: NS,
					inject: (sessionId) => ({
						api,
						directory: scope.modelDirectories.directoryFor(sessionId),
						shared
					})
				}, NearTokenPicker);
				shared.config.composer({ enable: false });
				return () => {
					release();
					shared.config.composer({ enable: true });
				};
			});
		}
		/**
		* Draw the group level inside the shipped model menu, changing nothing about it.
		* @param scope - context carrying the slot registry and the model directories.
		* @param api - the NearToken Host API.
		*/
		function registerMenuLevel(scope, api) {
			const models = scope.modelDirectories;
			const face = {
				read: (sessionId, model) => api.group(sessionId, model),
				save: (sessionId, model, group) => api.saveGroup({
					session: sessionId,
					model,
					group
				}),
				directory: (sessionId) => models.directoryFor(sessionId).store,
				adopt: async (sessionId, provider, legacyId) => {
					const at = legacyId.lastIndexOf("::");
					const bare = at <= 0 ? "" : legacyId.slice(at + 2);
					if (at <= 0 || bare === "") return false;
					await api.saveGroup({
						session: sessionId,
						model: bare,
						group: legacyId.slice(0, at),
						remember: false
					});
					return (await models.directoryFor(sessionId).select({
						provider,
						model: bare
					})).ok;
				},
				readLink: () => api.link(),
				saveLink: (patch) => api.saveLink(patch),
				readGuard: () => api.guard(),
				saveGuard: (enabled) => api.saveGuard(enabled),
				readTier: (sessionId, model) => api.serviceTier(sessionId, model),
				saveTier: (sessionId, model, tier) => api.saveServiceTier({
					session: sessionId,
					model,
					tier
				})
			};
			scope.slots.inject("conversation.input.model.options", () => scope.slots.register({
				name: "conversation.input.model.options",
				id: "neartoken-group",
				order: -20,
				locale: NS
			}, makeGroupMenuEntry(face)));
			scope.slots.inject("conversation.input.model.pane", () => scope.slots.register({
				name: "conversation.input.model.pane",
				key: GROUP_PANE_KEY,
				locale: NS
			}, makeGroupPane(face)));
			scope.slots.inject("conversation.input.model.pane", () => scope.slots.register({
				name: "conversation.input.model.pane",
				key: SERVICE_TIER_PANE_KEY,
				locale: NS
			}, makeServiceTierPane(face)));
		}
		//#endregion
		exports.SpotlightResultView = SpotlightResultView;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map