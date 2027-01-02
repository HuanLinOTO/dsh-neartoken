import { createRequire } from "node:module";
import { createHash, createHmac, randomBytes } from "node:crypto";
import z from "@deepseek-ai/schemastery";
import { credentialRef, isCredentialRefName } from "@deepseek-ai/dsh-credentials";
import { HarnessError, LlmAdapter, LlmError, ProviderRequestId, attributionHeaders, errorChain, isContextWindowExceededError, isQuotaExceededError } from "@deepseek-ai/dsh-llm";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { RUN_CODE_NAME, ToolArgsError, ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
import { brotliCompress, constants, zstdCompressSync } from "node:zlib";
import { promisify } from "node:util";
import { AttachmentId } from "@deepseek-ai/dsh-attachment";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { brandString } from "@deepseek-ai/dsh-brand";
import { spawn } from "node:child_process";
//#region src/host/dsh-go/redraw.ts
/**
* A tap's answer must not carry a `refresh` effect.
*
* The App carries that effect out inside the invoke that returned it: it
* re-reads the view, and a view read starts a new generation of the surface.
* The answer is then judged as belonging to a surface that no longer exists and
* the input that sent it states 「未保存，请重试」 over a write that landed. Ask
* for the redraw on this channel instead, once the answer is in — see
* models-panel's redrawView, which debounces the ask behind the latest tap.
*
* Ask the App to fetch this panel's view again a moment after a read starts.
*
* A panel's first read starts from `data`, which the bridge calls while it
* builds the view response — before the App has subscribed to the panel's
* stream. A `refresh` fired inside that window reaches no subscriber, and the
* panel would stay on its skeleton until it was reopened. One delayed ask lands
* after the subscription exists; the idempotent fetch costs one small response.
* @param refresh - the panel's redraw channel, when the host wired one.
* @param panelId - the panel to have refetched.
* @param delayMs - how long to wait for the subscription; 1.2 s covers a phone
* frame plus the response round trip.
*/
function scheduleRedraw(refresh, panelId, delayMs = 1200) {
	if (refresh === void 0) return;
	setTimeout(() => {
		refresh(panelId);
	}, delayMs).unref?.();
}
//#endregion
//#region src/host/dsh-go/account-panel.ts
/** The panel id the bundle patch declares, and what every refresh effect names. */
const ACCOUNT_PANEL_ID = "account";
/** How old a snapshot may be before the next view asks for a fresh one. */
const FRESH_MS = 3e4;
/** The same, while an authorization is being confirmed: the grant can land at any moment. */
const PENDING_FRESH_MS = 2e3;
/**
* How long the watcher keeps looking when the site never stated an expiry: a
* cache that never changes must not leave a timer alive forever.
*/
const WATCH_FALLBACK_MS = 9e5;
/** What a tap says while the site is being asked. */
const CONNECTING = "正在连接 NearToken…";
const DISCONNECTING = "正在断开…";
const REFRESHING = "正在刷新余额…";
/** The one-line toast a copied address leaves behind. */
const COPIED = "已复制";
/** The toast that stands in for a link the App refuses to open. */
const MANUAL_OPEN = "地址已复制，请在浏览器中打开";
/** The longest failure one line states; a site's own message can be anything. */
const MAX_FAILURE_CHARS = 200;
/**
* One failure as a line the page can hold.
* @param message - whatever the account or the site reported.
* @returns the message, shortened to one readable line.
*/
function brief(message) {
	const letters = [...message];
	if (letters.length <= MAX_FAILURE_CHARS) return message;
	return `${letters.slice(0, 199).join("")}…`;
}
/**
* One thrown value as the message the page shows.
* @param error - whatever a step threw.
* @returns its own message for an Error, its text otherwise.
*/
function messageOf$3(error) {
	return error instanceof Error ? error.message : String(error);
}
/**
* The shape one status reads as.
* @param status - the account's current state.
* @returns the page's phase.
*/
function accountPhaseOf(status) {
	if (status.pending !== void 0) return "pending";
	return status.configured ? "connected" : "idle";
}
/**
* What one cached snapshot would draw, as one comparable string.
*
* The page is a pure function of the snapshot, so two snapshots that draw the
* same page must compare equal: only then can a background read that changed
* nothing stay silent instead of making the App fetch the same view again.
* @param status - the cached status, absent before the first read lands.
* @param lastError - why the last tap started here failed.
* @param readError - why the last background read failed.
* @returns the summary.
*/
function summaryKey(status, lastError, readError) {
	const tail = `${lastError ?? ""}|${readError ?? ""}`;
	if (status === void 0) return `none|${tail}`;
	const account = status.account;
	return [
		status.configured ? "1" : "0",
		status.baseURL,
		status.tokenName,
		status.error ?? "",
		status.pending === void 0 ? "" : `${status.pending.userCode}|${status.pending.verificationUriComplete}|${String(status.pending.expiresAt)}`,
		account?.username ?? "",
		account?.displayName ?? "",
		account?.group ?? "",
		account?.balance ?? "",
		account?.used ?? "",
		tail
	].join("\0");
}
/**
* The page a tap opens: the code-prefilled address when the site published one.
* @param pending - the authorization in progress.
* @returns the address to open, or to hand over for copying.
*/
function confirmationUrl(pending) {
	return pending.verificationUriComplete !== "" ? pending.verificationUriComplete : pending.verificationUri;
}
/**
* The address as an `https` link the App accepts.
*
* The bridge refuses anything else, and a site served over plain http during
* development is a real case, so such an address is handed over for copying
* instead of being dropped.
* @param address - any address.
* @returns the normalized https address, or undefined.
*/
function httpsOnly(address) {
	try {
		const parsed = new URL(address);
		return parsed.protocol === "https:" ? parsed.href : void 0;
	} catch (_error) {
		return;
	}
}
/**
* Watch one device authorization's phase until it moves.
*
* The acceptance side of the flow happens in the user's browser, so the only
* thing this side can do is look again: it reads the phase every `intervalMs`,
* and the first read that is no longer `pending` — a grant, a refusal, an
* expiry — asks for one redraw, then stops. Reads are serial, so two of them
* never overlap and a stopped watcher never schedules a third.
* @param deps - the account to poll and the refresh to ask for.
* @param options - the clock, the cadence and where the phase comes from.
* @returns the watcher, already running.
*/
function createAuthorizationWatcher(deps, options = {}) {
	const intervalMs = options.intervalMs ?? 2e3;
	const now = options.now ?? (() => Date.now());
	const schedule = options.setTimeout ?? ((callback, ms) => setTimeout(callback, ms));
	const unschedule = options.clearTimeout ?? ((handle) => {
		clearTimeout(handle);
	});
	let stopped = false;
	let handle;
	let phase;
	let deadline = now() + WATCH_FALLBACK_MS;
	const stop = () => {
		if (stopped) return;
		stopped = true;
		if (handle !== void 0) unschedule(handle);
		handle = void 0;
	};
	const settle = () => {
		if (stopped) return;
		stop();
		deps.refresh?.(ACCOUNT_PANEL_ID);
	};
	const readPhase = async () => {
		try {
			return await (options.status !== void 0 ? options.status() : deps.account.status());
		} catch (_error) {
			return;
		}
	};
	const tick = async () => {
		if (stopped) return;
		const status = await readPhase();
		if (stopped) return;
		if (status !== void 0) {
			const current = accountPhaseOf(status);
			if (current !== phase) {
				if (phase !== void 0) {
					settle();
					return;
				}
				phase = current;
				if (current !== "pending") {
					settle();
					return;
				}
			}
			const expiresAt = status.pending?.expiresAt;
			if (expiresAt !== void 0) deadline = expiresAt;
		}
		if (now() >= deadline) {
			settle();
			return;
		}
		handle = schedule(() => {
			tick();
		}, intervalMs);
	};
	tick();
	return { stop };
}
/** The account's display label: the site's name, and the handle behind it. */
function accountLabel(status) {
	const account = status.account;
	if (account === void 0) return "—";
	if (account.displayName === "" || account.displayName === account.username) return account.username;
	return account.username === "" ? account.displayName : `${account.displayName} @${account.username}`;
}
/** The confirmation in progress: the code, its lifetime and the two ways out. */
function pendingBody(pending) {
	const minutes = Math.max(1, Math.round((pending.expiresAt - Date.now()) / 6e4));
	return [
		{
			type: "text",
			text: "已发起授权，请在浏览器中确认。",
			tone: "muted"
		},
		{
			type: "text",
			text: pending.userCode,
			style: {
				size: "display",
				weight: "bold",
				align: "center"
			}
		},
		{
			type: "text",
			text: `本次确认 ${minutes} 分钟内有效`,
			tone: "muted",
			style: { align: "center" }
		},
		{
			type: "actions",
			items: [{
				label: "打开浏览器确认",
				action: "open",
				icon: "external",
				style: "primary"
			}, {
				label: "复制链接",
				action: "copy",
				icon: "copy"
			}]
		},
		{
			type: "text",
			text: confirmationUrl(pending),
			tone: "muted",
			style: { size: "caption" }
		},
		{
			type: "actions",
			items: [{
				label: "取消",
				action: "cancel",
				icon: "clear"
			}]
		}
	];
}
/** The connected card: what the wallet holds, whose it is, and what to do next. */
function connectedBody(status) {
	const account = status.account;
	return [
		{
			type: "row",
			children: [{
				type: "metric",
				label: "剩余额度",
				value: account?.balance ?? "—"
			}, {
				type: "metric",
				label: "已用额度",
				value: account?.used ?? "—"
			}]
		},
		{
			type: "keyValue",
			items: [
				{
					label: "账号",
					value: accountLabel(status)
				},
				{
					label: "分组",
					value: account?.group === void 0 || account.group === "" ? "—" : account.group
				},
				{
					label: "API 令牌",
					value: status.tokenName
				}
			]
		},
		{
			type: "actions",
			items: [{
				label: "刷新余额",
				action: "refresh",
				icon: "refresh",
				style: "primary"
			}, {
				label: "断开连接",
				action: "disconnect",
				icon: "power"
			}]
		}
	];
}
/** The offer made before anything is connected. */
function disconnectedBody(status) {
	return [
		{
			type: "text",
			text: "尚未连接 NearToken 账号。"
		},
		{
			type: "text",
			text: status.baseURL,
			tone: "muted",
			style: { size: "caption" }
		},
		{
			type: "actions",
			items: [{
				label: "连接",
				action: "connect",
				icon: "link",
				style: "primary"
			}]
		}
	];
}
/**
* The page before the first read lands.
* @returns a one-line view; the App asks again once the cache is filled.
*/
function accountSkeletonView() {
	return {
		v: 2,
		type: "stack",
		children: [{
			type: "callout",
			tone: "info",
			text: "正在读取连接状态…"
		}]
	};
}
/**
* The page for one cached snapshot.
* @param status - the account's current state.
* @param failure - why the last tap or background read failed, when it did.
* @returns the view tree; a reported failure rides at the top.
*/
function accountView(status, failure = void 0) {
	const children = [];
	const reported = status.error !== void 0 && status.error !== "" ? status.error : failure;
	if (reported !== void 0 && reported !== "") children.push({
		type: "callout",
		tone: "bad",
		text: brief(reported)
	});
	if (status.pending !== void 0) children.push(...pendingBody(status.pending));
	else if (status.configured) children.push(...connectedBody(status));
	else children.push(...disconnectedBody(status));
	return {
		v: 2,
		type: "stack",
		children
	};
}
/**
* The account panel.
*
* One instance owns one cache, one authorization watcher and one freshness
* loop, so a tap that starts a second attempt retires the previous timer before
* another exists.
* @param deps - the account and the way to ask the App to re-read the view.
* @param options - the clocks; omitted outside tests.
* @returns the panel definition the bundle patch registers.
*/
function accountPanel(deps, options = {}) {
	const clock = options.clock ?? {};
	const now = clock.now ?? (() => Date.now());
	const later = clock.setTimeout ?? ((callback, ms) => setTimeout(callback, ms));
	const cancelLater = clock.clearTimeout ?? ((handle) => {
		clearTimeout(handle);
	});
	/** The last status a background read landed; the view draws only this. */
	let cached;
	/** When that snapshot was read, for the staleness check. */
	let loadedAt;
	/** Whether a read is on the wire, so a second one is not started. */
	let loading = false;
	/** Why the last tap started here failed, until a later one succeeds. */
	let lastError;
	/** Why the last background read failed, until one succeeds. */
	let readError;
	/** What the App has already been shown or told about; a repeat stays silent. */
	let rendered = summaryKey(void 0, void 0, void 0);
	let watcher;
	const stopWatching = () => {
		watcher?.stop();
		watcher = void 0;
	};
	/** Ask the App for a fresh view, unless it already has this one. */
	const announce = () => {
		const key = summaryKey(cached, lastError, readError);
		if (key === rendered) return;
		rendered = key;
		deps.refresh?.(ACCOUNT_PANEL_ID);
	};
	const startWatching = () => {
		stopWatching();
		watcher = createAuthorizationWatcher({
			...deps,
			refresh: () => {
				announce();
			}
		}, {
			...options.watch,
			status: () => cached
		});
	};
	/**
	* Read the account once and fold the answer into the cache.
	*
	* The only place in this panel that waits for the site. Callers are always a
	* tap's promise chain, a view that found nothing cached, or the freshness
	* loop — never a path the bridge is timing.
	* @returns after the cache was updated, or the read failed.
	*/
	const ensure = async () => {
		if (loading) return;
		loading = true;
		try {
			cached = await deps.account.status();
			loadedAt = now();
			readError = void 0;
			if (cached.pending === void 0) stopWatching();
		} catch (error) {
			readError = messageOf$3(error);
			loadedAt = now();
		} finally {
			loading = false;
		}
		announce();
	};
	/**
	* Land one step's outcome, then read the account again.
	* @param step - the running request; nothing waits for it here.
	*/
	const report = (step) => {
		step.then(() => {
			lastError = void 0;
			ensure();
		}, (error) => {
			lastError = messageOf$3(error);
			announce();
		});
	};
	/** Whether the cache is old enough that the next view should refresh it. */
	const stale = () => {
		if (loadedAt === void 0) return true;
		const window = cached?.pending === void 0 ? FRESH_MS : PENDING_FRESH_MS;
		return now() - loadedAt >= window;
	};
	/** The pending record a copy or open tap works on, read from the cache alone. */
	const pendingNow = () => cached?.pending;
	return {
		view: (_scope, _caps) => {
			rendered = summaryKey(cached, lastError, readError);
			const status = cached;
			if (status === void 0) return accountSkeletonView();
			if (stale()) ensure();
			return accountView(status, lastError ?? readError);
		},
		data: (_scope, emit) => {
			let stopped = false;
			let handle;
			const loop = async () => {
				if (stopped) return;
				if (cached === void 0) scheduleRedraw(deps.refresh, ACCOUNT_PANEL_ID);
				await ensure();
				if (stopped) return;
				const phase = cached === void 0 ? "idle" : accountPhaseOf(cached);
				emit({ phase });
				handle = later(() => {
					loop();
				}, phase === "pending" ? PENDING_FRESH_MS : FRESH_MS);
			};
			loop();
			return () => {
				stopped = true;
				if (handle !== void 0) cancelLater(handle);
				handle = void 0;
			};
		},
		actions: {
			/**
			* Start one device authorization.
			*
			* Asking the site for a code is a network round trip, so the tap answers a
			* toast and the answer lands later: a code starts the watcher, a refusal is
			* kept for the page to state, and either way the cache is read back.
			*/
			connect() {
				stopWatching();
				deps.account.begin().then((outcome) => {
					if (outcome.status === "pending") {
						lastError = void 0;
						startWatching();
					} else lastError = outcome.message;
					ensure();
				}, (error) => {
					lastError = messageOf$3(error);
					announce();
				});
				return [{
					type: "toast",
					text: CONNECTING
				}];
			},
			/** Abandon the authorization in progress; withdrawing it is local work. */
			async cancel() {
				stopWatching();
				await deps.account.cancel();
				ensure();
				return [{
					type: "refresh",
					id: ACCOUNT_PANEL_ID
				}];
			},
			/** Read the wallet again: the site moves these numbers with every request. */
			refresh() {
				report(deps.account.refreshWallet());
				return [{
					type: "toast",
					text: REFRESHING
				}];
			},
			/** Forget the stored key, and ask the site to revoke it. */
			disconnect() {
				stopWatching();
				report(deps.account.signOut());
				return [{
					type: "toast",
					text: DISCONNECTING
				}];
			},
			/** Hand the confirmation page to the App, which confirms the domain first. */
			open() {
				const pending = pendingNow();
				if (pending === void 0) return void 0;
				const address = confirmationUrl(pending);
				const link = httpsOnly(address);
				if (link !== void 0) return [{
					type: "link",
					url: link
				}];
				return [{
					type: "copy",
					text: address
				}, {
					type: "toast",
					text: MANUAL_OPEN
				}];
			},
			/** Put the confirmation address on the clipboard. */
			copy() {
				const pending = pendingNow();
				if (pending === void 0) return void 0;
				return [{
					type: "copy",
					text: confirmationUrl(pending)
				}, {
					type: "toast",
					text: COPIED
				}];
			}
		}
	};
}
//#endregion
//#region src/host/model-order.ts
/**
* Model-square ordering, ported from the site's own default sort.
*
* The Model Square (the site's pricing page, and the landing index built from
* it) does not list models in catalog order. Every provider's newest generation
* leads, its own older ones follow, and inside one generation the variant
* decides: a Claude fable ahead of opus and sonnet, a GPT astra ahead of sol,
* terra and luna, and any provider's pro ahead of its flash. The native panel
* lists that same catalog, so it orders it the same way instead of showing
* whatever order the pricing payload happened to carry.
*
* Ported from the site's web/src/features/pricing/lib/model-version.ts, where
* that default sort is defined; its tests are ported with it.
*
* Nothing here reads or writes anything.
*
* @module
*/
/** Leading generation of a name, plus its sub version (5-5 reads as 5.5). */
const MODEL_VERSION_PATTERN = /(\d+)(?:[.-](\d{1,2}))?/;
/** Model variants, most capable first. */
const VARIANT_RANKS = {
	mythos: 10,
	fable: 9,
	opus: 8,
	sonnet: 7,
	haiku: 6,
	astra: 10,
	sol: 9,
	terra: 8,
	luna: 7,
	pro: 6,
	flash: 5
};
/** A name without a known variant is the standard model of its generation. */
const DEFAULT_VARIANT_RANK = 6;
/**
* Read the generation and sub version of a model name.
*
* A dash counts as the sub version separator, so claude-opus-5-5 is 5.5, while
* GLM5.2N is 5.2 with the number glued to the name.
* @param modelName - a bare model name.
* @returns both numbers, or undefined for a name that carries no version.
*/
function parseModelVersion(modelName) {
	const match = MODEL_VERSION_PATTERN.exec(modelName.trim().toLowerCase());
	if (match === null) return void 0;
	return {
		major: Number(match[1]),
		minor: match[2] === void 0 ? 0 : Number(match[2])
	};
}
/**
* Rank the variant a model name is built from, so gpt-6-astra-basispoints ranks
* as an astra and deepseek-v4-pro as a pro.
* @param modelName - a bare model name.
* @returns the rank, larger meaning more capable; a name with no known variant
* ranks as the standard model of its generation, ahead of a flash sibling.
*/
function modelVariantRank(modelName) {
	let rank = 0;
	for (const token of modelName.toLowerCase().split(/[-_.\s]+/)) rank = Math.max(rank, VARIANT_RANKS[token] ?? 0);
	return rank === 0 ? DEFAULT_VARIANT_RANK : rank;
}
/**
* The provider a model name belongs to: its first word with the version cut
* off, so claude-opus-5-5 and claude-haiku-4-5 both belong to claude.
* @param modelName - a bare model name.
* @returns the vendor key.
*/
function modelVendor(modelName) {
	return (modelName.trim().toLowerCase().split(/[-_.\s]+/)[0] ?? "").replace(/\d.*$/, "");
}
/**
* Map every provider to the newest generation it ships.
*
* This is what keeps a vendor whose latest release is still 4.7 from sinking
* below another vendor's older line: a model is compared against its own
* provider's newest generation, not against the catalog's.
* @param modelNames - every model name in the catalog.
* @returns the newest generation per vendor, for the names that state one.
*/
function buildNewestGenerationByVendor(modelNames) {
	const newest = /* @__PURE__ */ new Map();
	for (const name of modelNames) {
		const version = parseModelVersion(name);
		if (version === void 0) continue;
		const vendor = modelVendor(name);
		const current = newest.get(vendor) ?? 0;
		if (version.major > current) newest.set(vendor, version.major);
	}
	return newest;
}
/**
* How many generations a model is behind the newest one of its own provider.
* @param version - the model's version.
* @param modelName - the model's name, for the vendor it belongs to.
* @param newestByVendor - the reference buildNewestGenerationByVendor built.
* @returns the gap; 0 for a model on its provider's current generation, and for
* a vendor the reference does not know.
*/
function generationGap(version, modelName, newestByVendor) {
	const newest = newestByVendor?.get(modelVendor(modelName));
	if (newest === void 0) return 0;
	return Math.max(0, newest - version.major);
}
/**
* Order two model names the way the Model Square's default sort does: by how
* close each is to its own provider's newest generation, then newest generation
* first, then the variant, the sub version, and finally the name. A name with no
* version number comes last.
* @param a - one model name.
* @param b - the other model name.
* @param newestByVendor - the reference buildNewestGenerationByVendor built.
* @returns a negative, zero or positive comparator result.
*/
function compareModelsByVersion(a, b, newestByVendor) {
	const left = parseModelVersion(a);
	const right = parseModelVersion(b);
	if (left === void 0 || right === void 0) {
		if (left !== void 0) return -1;
		if (right !== void 0) return 1;
		return a.localeCompare(b);
	}
	const byGap = generationGap(left, a, newestByVendor) - generationGap(right, b, newestByVendor);
	if (byGap !== 0) return byGap;
	if (left.major !== right.major) return right.major - left.major;
	const byVariant = modelVariantRank(b) - modelVariantRank(a);
	if (byVariant !== 0) return byVariant;
	if (left.minor !== right.minor) return right.minor - left.minor;
	return a.localeCompare(b);
}
//#endregion
//#region src/host/chat-select.ts
/**
* The group dimension folded out of the catalog, for the native model panel.
*
* The NearToken provider expands the site's pricing into one catalog route per
* (group, model) pair, named `"<model> @ <group>"` and described by
* `分组倍率 <n>x`. The native panel keeps the group as its own level and lists
* one row per model, so this module folds the flat route list back into
* (model, variants) pairs and answers the questions its taps ask: which group a
* model should route to, which effort to keep, and how a route id is spelled.
*
* The rules are ported from the browser half's `client/groups.ts`, where the
* product behaviour was settled: the group in use first, then the group whose
* badge set matches it, then the one sharing the most badges, then catalog
* order. Nothing here reads or writes anything.
*
* @module
*/
/** Separator the catalog puts between a group and a model in a route id. */
const ROUTE_SEPARATOR = "::";
/** The ratio caption the catalog stores in a route's description (`分组倍率 0.4x`). */
const RATIO_PATTERN$3 = /([0-9]+(?:\.[0-9]+)?)x/;
/** One `[...]` badge at the front of a group name. */
const BADGE_PATTERN = /^\[([^\]]+)\]/;
/**
* Spell one offering's catalog route id.
* @param group - the group name the site publishes.
* @param model - the bare model name.
* @returns the `<group>::<model>` id the catalog and the session controller use.
*/
function modelRouteId(group, model) {
	return `${group}${ROUTE_SEPARATOR}${model}`;
}
/**
* The badge texts a group name opens with.
* @param group - a group name, e.g. `[低价][反重力] Claude`.
* @returns the tags in order, trimmed and without their brackets.
*/
function groupBadges(group) {
	const badges = [];
	let rest = group.trim();
	for (;;) {
		const match = BADGE_PATTERN.exec(rest);
		if (match === null) break;
		const text = (match[1] ?? "").trim();
		if (text.length > 0) badges.push(text);
		rest = rest.slice(match[0].length).trimStart();
	}
	return badges;
}
/**
* The group's own name, with its badge prefix removed.
* @param group - a group name, e.g. `[低价][反重力] Claude`.
* @returns the name the badges describe.
*/
function groupName(group) {
	let rest = group.trim();
	for (;;) {
		const match = BADGE_PATTERN.exec(rest);
		if (match === null) break;
		rest = rest.slice(match[0].length).trimStart();
	}
	return rest.trim();
}
/**
* Render one group name as the single line a picker option shows.
*
* The badges come first because they carry the tier, and the group's own name
* follows because it carries the family; a group without badges reads as its
* name alone, and one that is nothing but badges reads as those.
* @param group - a group name, e.g. `[低价][满血] 国模`.
* @returns the display label, e.g. `低价 · 满血 · 国模`.
*/
function groupLabel(group) {
	const name = groupName(group);
	const badges = groupBadges(group);
	if (badges.length === 0) return name;
	const head = badges.join(" · ");
	return name.length === 0 ? head : `${head} · ${name}`;
}
/**
* Render one group's multiplier the way the catalog states it.
* @param ratio - the multiplier read from a route description.
* @returns the caption (`0.4x`), or undefined when there is no ratio to show.
*/
function groupRatioLabel(ratio) {
	if (ratio === void 0 || !Number.isFinite(ratio)) return void 0;
	return `${ratio}x`;
}
/**
* Read one group's multiplier out of a route description.
* @param description - the catalog entry's description (`分组倍率 0.4x`).
* @returns the multiplier, or undefined when the description states none.
*/
function ratioOf(description) {
	if (description === void 0) return void 0;
	const match = RATIO_PATTERN$3.exec(description);
	if (match === null) return void 0;
	const ratio = Number.parseFloat(match[1] ?? "");
	return Number.isFinite(ratio) ? ratio : void 0;
}
/**
* Fold one catalog route into the offering it describes.
* @param route - one (group, model) route, in catalog order.
* @returns the variant the panel lists and submits.
*/
function variantOf(route) {
	const ratio = ratioOf(route.description);
	return {
		routeId: modelRouteId(route.group, route.model),
		group: route.group,
		...route.groupRef === void 0 ? {} : { groupRef: route.groupRef },
		...ratio === void 0 ? {} : { ratio },
		...route.contextWindow === void 0 ? {} : { contextWindow: route.contextWindow },
		...route.maxTokens === void 0 ? {} : { maxTokens: route.maxTokens },
		efforts: route.reasoning === void 0 ? [] : [...route.reasoning]
	};
}
/**
* Fold the catalog into one row per model, keeping every group as a variant.
*
* Rows are ordered the way the site's Model Square orders them — every vendor's
* newest generation first, its older ones after, the more capable variant of a
* generation ahead of its siblings (see model-order.ts) — because the panel
* lists the same catalog and a model that leads the square has to lead here too.
* The variants inside a row keep the order the site gave them: the groups of one
* model are never reordered.
* @param routes - every (group, model) route, in catalog order.
* @returns one row per distinct model name, in Model Square order.
*/
function foldRoutes(routes) {
	const byModel = /* @__PURE__ */ new Map();
	for (const route of routes) {
		const variant = variantOf(route);
		const variants = byModel.get(route.model);
		if (variants === void 0) byModel.set(route.model, [variant]);
		else variants.push(variant);
	}
	const rows = [...byModel].map(([model, variants]) => ({
		model,
		variants
	}));
	const newestByVendor = buildNewestGenerationByVendor(rows.map((row) => row.model));
	return rows.toSorted((left, right) => compareModelsByVersion(left.model, right.model, newestByVendor));
}
/**
* The badge texts of one group, compared case-insensitively.
* @param group - a group name.
* @returns its badges, trimmed and lowercased.
*/
function badgeTexts(group) {
	return groupBadges(group).map((badge) => badge.toLowerCase());
}
/**
* Pick the offering one model row should route to.
*
* The group in use wins whenever it offers the model. Otherwise the tier still
* says which offering the human wants, so a group named after another family
* (`[低价] DeepSeek` while the new model is offered as `[低价][备用] GPT Pro`)
* is matched by its badge set, then by how many badges it shares — never by
* taking the site's first entry, which is often the dearest group and reads as
* a silent reset.
* @param variants - every offering of one model, in catalog order.
* @param currentGroup - the group in use, if any.
* @returns the variant plus the rule that chose it, or undefined for no variants.
*/
function bestVariant(variants, currentGroup) {
	const first = variants[0];
	if (first === void 0) return void 0;
	if (currentGroup !== void 0) {
		const exact = variants.find((variant) => variant.group === currentGroup);
		if (exact !== void 0) return {
			variant: exact,
			reason: "current"
		};
	}
	const current = currentGroup === void 0 ? [] : badgeTexts(currentGroup);
	if (current.length === 0) return {
		variant: first,
		reason: "first"
	};
	let best;
	for (const variant of variants) {
		const badges = new Set(badgeTexts(variant.group));
		const shared = current.filter((text) => badges.has(text)).length;
		const same = shared === current.length && badges.size === current.length;
		if (best === void 0 || Number(same) - Number(best.same) > 0 || Number(same) === Number(best.same) && shared > best.shared) best = {
			variant,
			same,
			shared
		};
	}
	if (best === void 0 || best.shared === 0) return {
		variant: first,
		reason: "first"
	};
	return {
		variant: best.variant,
		reason: "tier"
	};
}
/**
* Keep the effort the human already picked when the new offering accepts it.
*
* The site publishes effort names in preference order and declares no default
* of its own, so the first name is the default this falls back to.
* @param variant - the offering the conversation would switch to.
* @param previous - the effort in use before the switch.
* @returns the effort to submit, or undefined for an offering without reasoning.
*/
function effortFor(variant, previous) {
	if (variant === void 0) return void 0;
	if (previous !== void 0 && variant.efforts.includes(previous)) return previous;
	return variant.efforts[0];
}
/**
* Pick the offering one conversation's stored choice routes to.
*
* The reference wins because it is the identity the site keeps across a
* rename; the name follows so a choice saved before references were stored
* still resolves. A group that is gone — deleted, or no longer offered for this
* model — leaves the conversation on the catalog's first offering, which is the
* stable order the menu and the caption already state, instead of a guess at
* what the old group's tier meant.
* @param offerings - every offering of one model, in catalog order.
* @param choice - the conversation's stored choice, if it made one.
* @returns the offering and the rule that chose it, or undefined for no offerings.
*/
function resolveOffering(offerings, choice) {
	const first = offerings[0];
	if (first === void 0) return void 0;
	if (choice === void 0) return {
		route: first,
		reason: "first"
	};
	if (choice.ref !== void 0) {
		const byRef = offerings.find((route) => route.groupRef !== void 0 && route.groupRef === choice.ref);
		if (byRef !== void 0) return {
			route: byRef,
			reason: "ref"
		};
	}
	const byName = offerings.find((route) => route.group === choice.value);
	if (byName !== void 0) return {
		route: byName,
		reason: "group"
	};
	return {
		route: first,
		reason: "first"
	};
}
/**
* Resolve one model's offering from the session's choice, then the user's
* saved model-level preferred group reference, then catalog order.
*
* The session choice is tried first against this model's offerings (rather
* than merely checking whether the session stored anything), so switching an
* existing conversation to another model whose offerings lack the old
* session's group still picks the new model's saved preference instead of
* dropping to the catalog's first row.
* @param offerings - every offering of one model, in catalog order.
* @param sessionChoice - the conversation's stored choice, if it made one.
* @param preferredRef - the user's saved group reference (`"#3"`) for this model.
* @returns the resolved offering and rule, or undefined for no offerings.
*/
function resolvePreferredOffering(offerings, sessionChoice, preferredRef) {
	const first = offerings[0];
	if (first === void 0) return void 0;
	if (sessionChoice !== void 0) {
		const matched = resolveOffering(offerings, sessionChoice);
		if (matched !== void 0 && matched.reason !== "first") return matched;
	}
	if (preferredRef !== void 0 && preferredRef !== "") {
		const byPref = offerings.find((route) => route.groupRef !== void 0 && route.groupRef === preferredRef);
		if (byPref !== void 0) return {
			route: byPref,
			reason: "preferred"
		};
	}
	return {
		route: first,
		reason: "first"
	};
}
/** Vendor spellings the picker keeps verbatim instead of capitalizing the first letter. */
const BRAND_SPELLING = {
	gpt: "GPT",
	glm: "GLM",
	deepseek: "DeepSeek",
	minimax: "MiniMax",
	mimo: "MiMo",
	xhigh: "XHigh",
	tts: "TTS"
};
/**
* Render one bare model name the way both pickers show it: hyphens become
* separators and every word is capitalized, so `claude-opus-5-c` reads
* `Claude Opus 5 C` while `gpt-5.5` keeps the vendor's own spelling.
*
* Ported from the browser half so one model reads the same on both surfaces;
* the trailing `-c` stays a word because the site pairs every such model with
* a twin that lacks it.
* @param model - a bare model name.
* @returns the display name.
*/
function displayModelName(model) {
	return model.split("-").filter((part) => part.length > 0).map((part) => BRAND_SPELLING[part.toLowerCase()] ?? part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
//#endregion
//#region src/host/dsh-go/models-panel.ts
/** This panel's id, as the manifest and the host's redraw channel spell it. */
const PANEL_ID = "models";
/** Most options one view-v2 select may carry; past it the list is cut and said so. */
const MAX_OPTIONS = 24;
/**
* Read one failed call as the text a view shows.
* @param failure - whatever the call rejected with.
* @returns the message, or the rejection spelled out.
*/
function messageOf$2(failure) {
	return failure instanceof Error ? failure.message : String(failure);
}
/**
* The new value of one bound input's change event.
* @param event - the tap, whose value member is `{ bind, value }` for a change.
* @returns the value the user picked, if the event was one.
*/
function changed(event) {
	const payload = event.value;
	if (typeof payload !== "object" || payload === null) return void 0;
	return payload.value;
}
/**
* One form submit's field values, keyed by their bind path.
* @param event - the tap, whose value member carries `values` for a submit.
* @returns the values, or an empty record when the event carried none.
*/
function formValues(event) {
	const payload = event.value;
	if (typeof payload !== "object" || payload === null) return {};
	const values = payload.values;
	if (typeof values !== "object" || values === null) return {};
	return values;
}
/**
* Render a token count the way the site's own console does.
* @param tokens - a declared capacity, in tokens.
* @returns the compact caption (`200K`, `1.5M`).
*/
function tokenLabel(tokens) {
	if (tokens >= 1e6) return `${Math.round(tokens / 1e5) / 10}M`;
	if (tokens >= 1e3) return `${Math.round(tokens / 1e3)}K`;
	return String(tokens);
}
/**
* State one offering's capacity facts as the rows a keyValue shows.
* @param variant - the offering the two pickers resolved to.
* @returns the rows, empty when the site declared no capacity.
*/
function offeringRows(variant) {
	const rows = [];
	if (variant.contextWindow !== void 0) rows.push(["上下文", tokenLabel(variant.contextWindow)]);
	if (variant.maxTokens !== void 0) rows.push(["输出上限", tokenLabel(variant.maxTokens)]);
	return rows;
}
/**
* The vendors the folded catalog spans, most current first.
*
* A view-v2 select may carry 24 options (the App's own control limit), and the
* site publishes more models than that, so the models are listed one vendor at a
* time: folding the catalog by vendor is what makes every model reachable
* instead of only the 24 newest.
* @param models - the folded catalog, in Model Square order.
* @returns each vendor key once, in the order its leading model appears.
*/
function vendorsOf(models) {
	const seen = /* @__PURE__ */ new Set();
	for (const entry of models) seen.add(modelVendor(entry.model));
	return [...seen];
}
/**
* The vendor whose models the picker lists.
* @param vendors - every vendor the catalog spans.
* @param draft - what this conversation last chose.
* @param selection - the resolved choice, absent while the catalog is empty.
* @returns the draft's vendor while the catalog still carries it, otherwise the
* vendor of the model in use.
*/
function listedVendor(vendors, draft, selection) {
	if (draft.vendor !== void 0 && vendors.includes(draft.vendor)) return draft.vendor;
	return selection === void 0 ? void 0 : modelVendor(selection.model);
}
/**
* The models one search text matches, in Model Square order.
*
* The match runs against both spellings: the id the site publishes and the name
* the dropdown shows, so 'gpt-5' and 'GPT 5' both find the same model.
* @param models - the models of one vendor.
* @param query - the text in the search field; empty keeps every model.
* @returns the matching models.
*/
function matchingModels(models, query) {
	const needle = query.trim().toLowerCase();
	if (needle === "") return models;
	return models.filter((entry) => entry.model.toLowerCase().includes(needle) || displayModelName(entry.model).toLowerCase().includes(needle));
}
/**
* Keep one select inside the option cap.
*
* The value the select holds is never cut away: the App validates a bound value
* against the options it was given, so dropping the current one would leave the
* field in error the moment a search narrows past it.
* @param values - every option value, in catalog order.
* @param current - the value the select is holding.
* @returns the values to offer, and how many were left out.
*/
function capped(values, current) {
	const kept = values.slice(0, MAX_OPTIONS);
	const hidden = Math.max(0, values.length - kept.length);
	if (kept.includes(current)) return {
		values: kept,
		hidden
	};
	if (kept.length < MAX_OPTIONS) kept.push(current);
	else kept[23] = current;
	return {
		values: kept,
		hidden
	};
}
/**
* Render one group option: the site's own name, badges and all, then its ratio.
* @param group - the group name exactly as the site publishes it.
* @param ratio - the group's multiplier, when the catalog states one.
* @returns the option label (`[低价][满血] 国模 · 0.5x`).
*/
function groupOptionLabel(group, ratio) {
	const caption = groupRatioLabel(ratio);
	return caption === void 0 ? group : `${group} · ${caption}`;
}
/**
* Resolve what the two pickers show for one draft.
*
* The model is the anchor: the draft's group is kept when that model offers it,
* and otherwise the tier decides which of the model's groups is meant (see
* bestVariant), so moving to a model named after another family keeps the tier
* the human was reading instead of dropping to whatever the site listed first.
* The effort follows the model.
* @param models - the folded catalog.
* @param draft - what this conversation last chose.
* @param preferredGroups - saved preferred group refs keyed by bare model id.
* @param preferModelGroup - whether to prefer `preferredGroups[model]` over the draft's group.
* @returns the resolved choice, or undefined for an empty catalog.
*/
function resolveSelection(models, draft, preferredGroups, preferModelGroup = false) {
	const anchor = models.find((entry) => entry.model === draft.model) ?? models[0];
	if (anchor === void 0) return void 0;
	const preferredRef = preferredGroups?.[anchor.model];
	const preferredVariant = preferModelGroup && preferredRef !== void 0 && preferredRef !== "" ? anchor.variants.find((variant) => variant.groupRef === preferredRef) : void 0;
	const offered = draft.group !== void 0 && anchor.variants.some((variant) => variant.group === draft.group);
	const group = preferredVariant?.group ?? (offered ? draft.group : bestVariant(anchor.variants, draft.group)?.variant.group ?? anchor.variants[0]?.group);
	if (group === void 0) return void 0;
	const variant = anchor.variants.find((candidate) => candidate.group === group);
	if (variant === void 0) return void 0;
	const effort = effortFor(variant, draft.effort);
	return {
		group,
		model: anchor.model,
		variant,
		...effort === void 0 ? {} : { effort }
	};
}
/**
* The vendor picker: the level that keeps every model reachable.
* @param vendors - every vendor the catalog spans, most current first.
* @returns the select node; the value is the vendor key.
*/
function vendorPicker(vendors) {
	return {
		type: "select",
		label: "厂商",
		bind: "data.vendor",
		options: vendors.map((vendor) => ({
			label: displayModelName(vendor),
			value: vendor
		})),
		onChange: "vendor"
	};
}
/**
* The model picker: one row per model, named the way the web picker names it and
* ordered the way the site's Model Square orders the same catalog.
* @param options - the bare model names to offer, in Model Square order.
* @returns the select node; the value is the bare name every route is built on.
*/
function modelPicker(options) {
	return {
		type: "select",
		label: "模型",
		bind: "data.model",
		options: options.map((model) => ({
			label: displayModelName(model),
			value: model
		})),
		onChange: "model"
	};
}
/**
* The group picker: the groups of the model the first picker holds.
* @param options - the group names to offer, in catalog order.
* @param ratioOfGroup - the multiplier each offered group states, by name.
* @returns the select node; the value is the full group name, badges included.
*/
function groupPicker(options, ratioOfGroup) {
	return {
		type: "select",
		label: "分组",
		bind: "data.group",
		options: options.map((group) => ({
			label: groupOptionLabel(group, ratioOfGroup.get(group)),
			value: group
		})),
		onChange: "group"
	};
}
/**
* The effort picker, offered only for a model that declares several levels.
* @param selection - the resolved choice, whose variant names the levels.
* @returns the picker node.
*/
function effortPicker(selection) {
	return {
		type: "segmented",
		label: "思考档位",
		bind: "data.effort",
		options: selection.variant.efforts.map((effort) => ({
			label: effort,
			value: effort
		})),
		onChange: "effort"
	};
}
/**
* The model tab: pick a vendor, then one of its models, then one of that model's
* groups, then the effort level, and state whatever a dropdown had to leave out.
*
* The vendor level exists because a select holds 24 options: listed flat, the
* catalog would end at its 24 newest models and the rest would only be reachable
* by typing. Folded by vendor, every model is a couple of taps away.
* @param models - the folded catalog.
* @param selection - the resolved choice, absent while the catalog is empty.
* @param draft - the conversation's draft, for the vendor and search text it carries.
* @param pending - whether the first read is still on the wire.
* @param failure - why the last read failed, if it did.
* @returns the tab's children.
*/
function modelTab(models, selection, draft, pending, failure) {
	if (pending) return [{
		type: "callout",
		tone: "info",
		text: "正在读取模型清单…"
	}];
	if (failure !== void 0) return [{
		type: "callout",
		tone: "bad",
		text: `读取模型清单失败：${failure}`
	}, {
		type: "actions",
		items: [{
			label: "重新读取",
			action: "reload"
		}]
	}];
	if (selection === void 0) return [{
		type: "callout",
		tone: "info",
		text: "站点没有返回模型清单"
	}];
	const vendors = vendorsOf(models);
	const vendor = listedVendor(vendors, draft, selection);
	const scoped = vendor === void 0 ? models : models.filter((entry) => modelVendor(entry.model) === vendor);
	const matching = matchingModels(scoped, draft.query ?? "");
	const modelOptions = capped(matching.map((entry) => entry.model), selection.model);
	const variants = models.find((entry) => entry.model === selection.model)?.variants ?? [selection.variant];
	const ratioOfGroup = new Map(variants.map((variant) => [variant.group, variant.ratio]));
	const groupOptions = capped(variants.map((variant) => variant.group), selection.group);
	const children = [];
	if (vendors.length > 1) children.push(vendorPicker(vendors));
	if (scoped.length > MAX_OPTIONS) children.push({
		type: "textField",
		label: "搜索模型",
		bind: "data.query",
		placeholder: "输入模型名片段",
		onChange: "query"
	});
	children.push(modelPicker(modelOptions.values));
	children.push(groupPicker(groupOptions.values, ratioOfGroup));
	if (selection.variant.efforts.length >= 2) children.push(effortPicker(selection));
	const facts = offeringRows(selection.variant);
	if (facts.length > 0) children.push({
		type: "keyValue",
		items: [...facts]
	});
	if (modelOptions.hidden > 0) children.push({
		type: "callout",
		tone: "info",
		text: `匹配到 ${matching.length} 个模型，只列出前 ${MAX_OPTIONS} 个，输入更精确的片段`
	});
	if (groupOptions.hidden > 0) children.push({
		type: "callout",
		tone: "info",
		text: `共 ${variants.length} 个分组，只列出前 ${MAX_OPTIONS} 个`
	});
	children.push({
		type: "text",
		tone: "muted",
		text: "要筛选模型清单，到网页版设置里勾选白名单"
	});
	return children;
}
/**
* The endpoint tab: the three addresses, the two endpoint switches, the custom
* address form, and the anti-degradation switch.
* @param link - the stored endpoint facts.
* @param error - why the last write was refused, if it was.
* @returns the tab's children.
*/
function endpointTab(link, error) {
	const children = [
		{
			type: "keyValue",
			items: [
				["站点", link.baseURL],
				["长连接端点", link.directBaseURL],
				["自定义端点", link.customBaseURL === "" ? "未设置" : link.customBaseURL]
			]
		},
		{
			type: "toggle",
			label: "长连接端点",
			bind: "data.direct",
			onChange: "link-direct"
		},
		{
			type: "toggle",
			label: "使用自定义端点",
			bind: "data.custom",
			onChange: "link-custom"
		},
		{
			type: "form",
			submit: "link-save",
			submitLabel: "保存地址",
			children: [{
				type: "textField",
				label: "自定义端点",
				bind: "data.endpoint",
				placeholder: "https://api.example.com"
			}]
		},
		{
			type: "toggle",
			label: "防降智",
			bind: "data.guard",
			onChange: "guard"
		}
	];
	if (error !== void 0) children.push({
		type: "callout",
		tone: "warn",
		text: error
	});
	return children;
}
/**
* The data the model tab's pickers start from.
* @param selection - the resolved choice, absent while the catalog is empty.
* @param draft - the conversation's draft, for the vendor and search text it carries.
* @param vendor - the vendor whose models are listed, when the catalog spans several.
* @returns the snapshot, with a member left out when it has no value: the App
* reads a missing bound value as an empty field, not as a fallback.
*/
function choiceValues(selection, draft, vendor) {
	const values = { query: draft.query ?? "" };
	if (vendor !== void 0) values.vendor = vendor;
	if (selection !== void 0) {
		values.model = selection.model;
		values.group = selection.group;
	}
	if (selection?.effort !== void 0) values.effort = selection.effort;
	return values;
}
/**
* The data the endpoint tab's switches start from.
* @param link - the stored endpoint facts, read synchronously.
* @param guard - the stored anti-degradation switch, read synchronously.
* @returns the snapshot of the four stored members.
*/
function endpointValues(link, guard) {
	return {
		direct: link.direct,
		custom: link.custom,
		endpoint: link.customBaseURL,
		guard: guard.enabled
	};
}
/**
* Build the panel the App draws, over the dependencies the composition wired.
* @param deps - the catalog, the model switch, and the endpoint writes.
* @returns the panel definition: a synchronous view, one data snapshot, seven actions.
*/
function modelsPanel(deps) {
	/** The last choice each conversation made, keyed by `sessionId` or `root`. */
	const drafts = /* @__PURE__ */ new Map();
	/** The last catalog this panel read, and whether a read is running. */
	let catalog = {
		routes: [],
		loaded: false,
		loading: false
	};
	/** The read on the wire, so a second view does not start a second one. */
	let loading;
	/** The redraw this panel has asked for and not yet sent, if any. */
	let redrawTimer;
	/**
	* @param scope - the conversation the panel belongs to.
	* @returns the key that conversation's draft is stored under.
	*/
	const keyOf = (scope) => scope.sessionId ?? "root";
	/**
	* Ask the App to re-read the view from outside an effect: a late write has no
	* tap to hang one on.
	*/
	const askRedraw = () => {
		deps.refresh?.(PANEL_ID);
	};
	/**
	* Ask for that redraw a moment later, once this tap's answer is in.
	*
	* A tap must not carry the redraw itself. The App answers a refresh effect by
	* re-reading the view inside the same invoke, and a view read starts a new
	* generation of the surface it belongs to — the answer still on its way back
	* then looks like it belongs to a surface that no longer exists, and the input
	* states 未保存，请重试 over a write that did land. So the tap updates the draft
	* and answers with nothing, and the redraw arrives on the host's own channel
	* once that answer has been read. One pending ask is enough: a newer tap
	* supersedes the one before it.
	*
	* The snapshot goes first: a panel's view read answers with the data feed's
	* last snapshot, not with a new one, so a redraw that did not push would show
	* the new group list beside the old chosen group and the picker would read
	* 选择 over a group that is set.
	*/
	const redrawView = () => {
		pushAll();
		if (deps.refresh === void 0) return;
		if (redrawTimer !== void 0) clearTimeout(redrawTimer);
		redrawTimer = setTimeout(() => {
			redrawTimer = void 0;
			askRedraw();
		}, 250);
		redrawTimer.unref?.();
	};
	/**
	* Record why a write was refused and ask for a redraw, which states it.
	* @param key - the conversation the refusal belongs to.
	* @param message - the one line to show.
	*/
	const refuse = (key, message) => {
		drafts.set(key, {
			...drafts.get(key),
			error: message
		});
		redrawView();
	};
	/**
	* Read the catalog once, then tell the App to redraw.
	*
	* Callers never await this: a view and a tap both answer within their own
	* window, and the catalog reaches them through the next redraw.
	* @returns the read, shared with every caller while it is on the wire.
	*/
	/**
	* Live panel subscriptions, one per open panel.
	*
	* A panel's data is pushed once when the App subscribes, which happens before
	* the first catalog read lands. The App keeps that first snapshot and falls
	* back to it for any field whose binding it holds, so the settled read has to
	* push the choice again — otherwise both dropdowns stay on their placeholder
	* even though the view already lists the models.
	*/
	const sinks = /* @__PURE__ */ new Set();
	/**
	* The values this panel states right now, resolved from the caches.
	* @param scope - the conversation the panel was opened for.
	* @returns the data snapshot for the App.
	*/
	const snapshotOf = (scope) => {
		const draft = drafts.get(keyOf(scope)) ?? {};
		const models = foldRoutes(catalog.routes);
		const selection = resolveSelection(models, draft, deps.preferredGroups?.(), draft.group === void 0);
		return {
			...choiceValues(selection, draft, listedVendor(vendorsOf(models), draft, selection)),
			...endpointValues(deps.link(), deps.guard())
		};
	};
	/** Push the current values to every open panel, after the caches changed. */
	const pushAll = () => {
		for (const sink of sinks) sink.emit(snapshotOf(sink.scope));
	};
	const ensureCatalog = () => {
		if (loading !== void 0) return loading;
		catalog = {
			...catalog,
			loading: true
		};
		loading = (async () => {
			try {
				catalog = {
					routes: await deps.catalog(),
					loaded: true,
					loading: false
				};
			} catch (error) {
				catalog = {
					...catalog,
					loading: false,
					error: messageOf$2(error)
				};
			} finally {
				loading = void 0;
				redrawView();
				pushAll();
			}
		})();
		return loading;
	};
	/**
	* Apply one choice to a conversation and route it there.
	*
	* The switch is started, not awaited: it talks to the session controller and
	* may outlast the tap's window. A refusal lands in the draft and redraws.
	* @param scope - the conversation being switched.
	* @param patch - the part of the draft this choice changes.
	* @returns the effects to return.
	*/
	const commit = (scope, patch, remember = false) => {
		const key = keyOf(scope);
		const previous = drafts.get(key);
		const modelChanged = patch.model !== void 0 && patch.model !== previous?.model;
		const preferModelGroup = patch.group === void 0 && (previous?.group === void 0 || modelChanged);
		const next = resolveSelection(foldRoutes(catalog.routes), {
			...previous,
			...patch
		}, deps.preferredGroups?.(), preferModelGroup);
		if (next === void 0) {
			drafts.set(key, {
				...previous,
				...patch
			});
			redrawView();
			return [];
		}
		drafts.set(key, {
			...previous,
			error: void 0,
			group: next.group,
			model: next.model,
			...next.effort === void 0 ? {} : { effort: next.effort }
		});
		deps.saveGroup(scope.sessionId, next.model, next.group, remember).then(() => deps.selectModel(scope.sessionId, {
			model: next.model,
			...next.effort === void 0 ? {} : { reasoningEffort: next.effort }
		})).then(void 0, (error) => {
			refuse(key, `切换失败：${messageOf$2(error)}`);
		});
		redrawView();
		return [];
	};
	/**
	* State a handler that throws as a line the view can show.
	*
	* The bridge answers a thrown handler with its own 500, which the App draws as
	* the same 「未保存，请重试」 a plain refusal gets; catching here keeps the
	* reason the write was refused.
	* @param run - the handler's body.
	* @returns the handler the panel registers.
	*/
	const safe = (run) => (scope, event) => {
		try {
			return run(scope, event);
		} catch (error) {
			refuse(keyOf(scope), `处理失败：${messageOf$2(error)}`);
			return [];
		}
	};
	/**
	* Write one endpoint patch through the settings page's own path.
	* @param scope - the conversation the panel belongs to.
	* @param patch - the members to store.
	* @param refusal - how a refusal opens its line, e.g. `端点设置保存失败`.
	* @returns the effects to return.
	*/
	const writeLink = (scope, patch, refusal) => {
		const key = keyOf(scope);
		deps.saveLink(patch).then(void 0, (error) => {
			refuse(key, `${refusal}：${messageOf$2(error)}`);
		});
		redrawView();
		return [];
	};
	/**
	* Draw this conversation's panel from the caches alone.
	*
	* A view has a 3 s budget of its own and a miss counts as a violation, so it
	* never waits for the site: with no catalog yet it draws the skeleton and
	* starts one read, whose redraw brings the list.
	* @param scope - the conversation the panel belongs to.
	* @returns the view tree.
	*/
	const render = (scope) => {
		const key = keyOf(scope);
		const draft = drafts.get(key) ?? {};
		const link = deps.link();
		deps.guard();
		const models = foldRoutes(catalog.routes);
		const selection = resolveSelection(models, draft, deps.preferredGroups?.(), draft.group === void 0);
		const pending = !catalog.loaded && catalog.error === void 0;
		if (selection !== void 0 && catalog.loaded) drafts.set(key, {
			...draft,
			group: selection.group,
			model: selection.model,
			...selection.effort === void 0 ? {} : { effort: selection.effort }
		});
		return {
			v: 2,
			type: "stack",
			title: "模型与分组",
			children: [{
				type: "tabs",
				items: [{
					label: "模型",
					children: [...modelTab(models, selection, draft, pending, catalog.error)]
				}, {
					label: "端点",
					children: [...endpointTab(link, draft.error)]
				}]
			}]
		};
	};
	return {
		view: (scope) => render(scope),
		data: (scope, emit) => {
			const sink = {
				scope,
				emit
			};
			sinks.add(sink);
			emit(snapshotOf(scope));
			if (!catalog.loaded && catalog.error === void 0) ensureCatalog();
			return () => {
				sinks.delete(sink);
			};
		},
		actions: {
			vendor: safe((scope, event) => {
				const vendor = changed(event);
				if (typeof vendor !== "string" || vendor === "") return [];
				const key = keyOf(scope);
				const target = foldRoutes(catalog.routes).find((entry) => modelVendor(entry.model) === vendor);
				if (target === void 0) return [];
				if (drafts.get(key)?.model === target.model) {
					drafts.set(key, {
						...drafts.get(key),
						vendor
					});
					redrawView();
					return [];
				}
				return commit(scope, {
					vendor,
					model: target.model
				});
			}),
			model: safe((scope, event) => {
				const model = changed(event);
				if (typeof model !== "string" || model === "") return [];
				return commit(scope, { model });
			}),
			group: safe((scope, event) => {
				const group = changed(event);
				if (typeof group !== "string" || group === "") return [];
				return commit(scope, { group }, true);
			}),
			effort: safe((scope, event) => {
				const effort = changed(event);
				if (typeof effort !== "string" || effort === "") return [];
				return commit(scope, { effort });
			}),
			query: safe((scope, event) => {
				const query = changed(event);
				if (typeof query !== "string") return [];
				const key = keyOf(scope);
				drafts.set(key, {
					...drafts.get(key),
					query
				});
				redrawView();
				return [];
			}),
			reload: safe(() => {
				catalog = {
					...catalog,
					error: void 0
				};
				ensureCatalog();
				return [];
			}),
			"link-direct": safe((scope, event) => {
				const direct = changed(event);
				if (typeof direct !== "boolean") return [];
				return writeLink(scope, { direct }, "端点设置保存失败");
			}),
			"link-custom": safe((scope, event) => {
				const custom = changed(event);
				if (typeof custom !== "boolean") return [];
				return writeLink(scope, { custom }, "端点设置保存失败");
			}),
			"link-save": safe((scope, event) => {
				const endpoint = formValues(event)["data.endpoint"];
				if (typeof endpoint !== "string") return [];
				return writeLink(scope, { endpoint: endpoint.trim() }, "地址保存失败");
			}),
			guard: safe((scope, event) => {
				const enabled = changed(event);
				if (typeof enabled !== "boolean") return [];
				const key = keyOf(scope);
				deps.saveGuard(enabled).then(void 0, (error) => {
					refuse(key, `防降智设置保存失败：${messageOf$2(error)}`);
				});
				redrawView();
				return [];
			})
		}
	};
}
//#endregion
//#region src/host/dsh-go/register.ts
/**
* Register the native panels on a host that has the dsh-go bridge.
* @param ctx - host context; the bridge is looked up inside it.
* @param deps - what the panels may read and write.
*/
function registerDshGo(ctx, deps) {
	ctx.inject(["dshGo"], (dshCtx) => {
		const service = dshCtx.dshGo;
		if (service === void 0) return;
		const wired = {
			...deps,
			refresh: (id) => {
				service.refresh(id);
			}
		};
		service.panel("account", accountPanel(wired));
		service.panel("models", modelsPanel(wired));
	});
}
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
* Add the invite code to one of the site's own addresses.
* @param address - the site's confirmation page, as the site issued it.
* @param code - the invite code, when there is one.
* @returns the same address carrying `aff`, or the address unchanged when there
* is no code or the address is not one this module can parse.
*/
function withAffiliateCode(address, code) {
	if (code === void 0) return address;
	let url;
	try {
		url = new URL(address);
	} catch (_error) {
		return address;
	}
	url.searchParams.set("aff", code);
	return url.toString();
}
//#endregion
//#region src/host/new-api.ts
/**
* The one HTTP call every site endpoint shares, and the error taxonomy of the
* answers it can get.
*
* Both the dashboard endpoints and the device-authorization endpoints answer the
* same `{ success, message, data }` envelope, but the device poll reports its
* normal states as `success: false` — so this module hands back the parsed body
* untouched and leaves every judgement to the caller. Only an unreachable site
* or an unparsable body is an error here.
*
* @module
*/
/**
* A dashboard call that could not produce the answer it was made for. The code
* names which layer refused: transport, HTTP status, or the site's own body.
*/
var NewApiError = class extends HarnessError {
	/**
	* @param message - what was called and what came back.
	* @param code - the failure layer (`NEW_API_UNREACHABLE`, `NEW_API_REFUSED`, `NEW_API_RESPONSE_INVALID`).
	* @param options - the underlying cause, when there is one.
	*/
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "NewApiError";
	}
};
/**
* Read one JSON object, or say the value is not one.
* @param value - any parsed JSON value.
* @returns the value when it is a plain object.
*/
function asObject$2(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/**
* Call one endpoint and return its whole body WITHOUT treating `success: false`
* as a failure.
*
* The device-authorization poll is the reason this exists: every answer that is
* not a grant — still waiting, polled too fast, denied, expired — is a body with
* `success: false` and one fixed message string, and reading that string is
* exactly what the caller needs to do. Only an unreachable site or an unparsable
* body is an error here.
* @param call - the endpoint, its method, and its body.
* @returns the parsed JSON body.
* @throws {NewApiError} when the site could not be reached or answered non-JSON.
*/
async function callNewApiBody(call) {
	const headers = { accept: "application/json" };
	if (call.sessionToken !== void 0) headers.authorization = `Bearer ${call.sessionToken}`;
	if (call.body !== void 0) headers["content-type"] = "application/json";
	let response;
	try {
		response = await fetch(`${call.baseURL}${call.path}`, {
			method: call.method,
			headers,
			...call.body === void 0 ? {} : { body: JSON.stringify(call.body) }
		});
	} catch (error) {
		throw new NewApiError(`NearToken: ${call.path} could not be reached`, "NEW_API_UNREACHABLE", { cause: error });
	}
	const payload = asObject$2(await response.json().catch(() => void 0));
	if (payload === void 0) throw new NewApiError(`NearToken: ${call.path} answered ${response.status} with a non-JSON body`, "NEW_API_RESPONSE_INVALID");
	return payload;
}
//#endregion
//#region src/host/device-flow.ts
/**
* The site's device-authorization flow (RFC 8628 shape): the plugin asks the
* site for a code, the human finishes the sign-in in their own browser, and the
* plugin polls until the site hands over the API key.
*
* No password ever reaches this plugin: the site's own login page authenticates
* the human, and the only thing that travels back is the key the site minted for
* this plugin.
*
* @module
*/
/** Start one authorization. */
const DEVICE_AUTHORIZE_PATH = "/api/dsh/device/authorize";
/** Poll one authorization. */
const DEVICE_TOKEN_PATH = "/api/dsh/device/token";
/** Revoke a key this plugin obtained. */
const DEVICE_REVOKE_PATH = "/api/dsh/device/revoke";
/** One non-empty string member, or undefined. */
function text$3(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/** One finite number member, or undefined. */
function num$1(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/**
* The device-authorization endpoints of one site.
*/
var DeviceAuthorizationClient = class {
	baseURL;
	/**
	* @param baseURL - site root without a trailing slash.
	*/
	constructor(baseURL) {
		this.baseURL = baseURL;
	}
	/**
	* Ask the site for a new authorization.
	* @param clientName - how the confirmation page names this device.
	* @param affiliateCode - invite code a referring page left on the browser
	* window; it rides along on the confirmation address so the site's own sign-up
	* pages can bind the inviter.
	* @returns the codes and the polling schedule.
	* @throws {NewApiError} when the site refuses or answers without a code.
	*/
	async authorize(clientName, affiliateCode) {
		const body = await callNewApiBody({
			baseURL: this.baseURL(),
			path: DEVICE_AUTHORIZE_PATH,
			method: "POST",
			body: { client_name: clientName }
		});
		if (body.success !== true) throw new NewApiError(`NearToken: 站点拒绝发起设备授权${messageOf$1(body) ? `: ${messageOf$1(body)}` : ""}`, "DEVICE_AUTHORIZE_REFUSED");
		const data = asObject$2(body.data);
		const deviceCode = text$3(data?.device_code);
		const userCode = text$3(data?.user_code);
		const verificationUri = text$3(data?.verification_uri);
		if (deviceCode === void 0 || userCode === void 0 || verificationUri === void 0) throw new NewApiError("NearToken: 设备授权应答缺少 device_code / user_code / verification_uri", "DEVICE_AUTHORIZE_INVALID");
		const expiresIn = num$1(data?.expires_in) ?? 600;
		const interval = num$1(data?.interval) ?? 5;
		return {
			deviceCode,
			userCode,
			verificationUri: withAffiliateCode(verificationUri, affiliateCode),
			verificationUriComplete: withAffiliateCode(text$3(data?.verification_uri_complete) ?? verificationUri, affiliateCode),
			expiresAt: Date.now() + expiresIn * 1e3,
			intervalMs: Math.max(1, interval) * 1e3
		};
	}
	/**
	* Ask the site whether the human decided yet.
	* @param deviceCode - the code from {@link authorize}.
	* @returns the outcome; only an unrecognized answer throws.
	* @throws {NewApiError} when the site answers neither a grant nor a known state.
	*/
	async poll(deviceCode) {
		const body = await callNewApiBody({
			baseURL: this.baseURL(),
			path: DEVICE_TOKEN_PATH,
			method: "POST",
			body: { device_code: deviceCode }
		});
		if (body.success === true) {
			const data = asObject$2(body.data);
			const accessToken = text$3(data?.access_token);
			if (accessToken === void 0) throw new NewApiError("NearToken: 设备授权应答缺少 access_token", "DEVICE_TOKEN_INVALID");
			return {
				status: "granted",
				accessToken,
				tokenName: text$3(data?.token_name) ?? "DSH",
				user: asObject$2(data?.user)
			};
		}
		switch (text$3(body.message)) {
			case "authorization_pending": return { status: "pending" };
			case "slow_down": return { status: "slow-down" };
			case "access_denied": return { status: "denied" };
			case "expired_token": return { status: "expired" };
			default: throw new NewApiError(`NearToken: 设备授权轮询返回了未知状态${messageOf$1(body) ? `: ${messageOf$1(body)}` : ""}`, "DEVICE_TOKEN_UNKNOWN");
		}
	}
	/**
	* Revoke one key on the site.
	* @param accessToken - the key to revoke.
	* @returns after the site acknowledged (a key already gone counts as revoked).
	* @throws {NewApiError} when the site refused the revocation.
	*/
	async revoke(accessToken) {
		const body = await callNewApiBody({
			baseURL: this.baseURL(),
			path: DEVICE_REVOKE_PATH,
			method: "POST",
			sessionToken: accessToken
		});
		if (body.success !== true) throw new NewApiError(`NearToken: 站点拒绝撤销令牌${messageOf$1(body) ? `: ${messageOf$1(body)}` : ""}`, "DEVICE_REVOKE_REFUSED");
	}
};
/**
* Read one body's `message` member.
* @param body - the site's answer.
* @returns the message when it carried one.
*/
function messageOf$1(body) {
	return text$3(body.message);
}
//#endregion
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
const TOPUP_PATH$1 = "/neartoken/topup";
/**
* Whether one address may be stored as the custom endpoint.
*
* Empty is allowed — it means "no address yet" — and otherwise the value must
* be an absolute http(s) URL, because that origin is where every chat request
* goes: another scheme would fail on the first message rather than here.
* @param value - any value, typically an untrusted request field.
* @returns true when the value may be stored.
*/
function isEndpointAddress(value) {
	const trimmed = value.trim();
	if (trimmed === "") return true;
	try {
		const { protocol } = new URL(trimmed);
		return protocol === "https:" || protocol === "http:";
	} catch (_error) {
		return false;
	}
}
/** Model family the anti-degradation switch serves: the fourth Gemini generation onward. */
const GEMINI_4_PREFIX = "gemini-4";
/** A vendor prefix in front of the family, as some routes publish it. */
const VENDOR_PREFIX$1 = /^(?:[a-z0-9-]+\/)+/;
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
	return (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase().replace(VENDOR_PREFIX$1, "").startsWith(GEMINI_4_PREFIX);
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
	return (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase().replace(VENDOR_PREFIX$1, "").includes(GPT_FAMILY);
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
/**
* @param value - any value, typically an untrusted request field.
* @returns true when the value names a selectable tier.
*/
function isServiceTier(value) {
	return typeof value === "string" && SERVICE_TIERS.includes(value);
}
/**
* The request-body fields one tier adds. The default tier adds none, so a body
* is byte-identical to what it was before the level existed.
* @param tier - the conversation's choice.
* @returns the body fields to merge in, or an empty object.
*/
function serviceTierFields(tier) {
	return tier === "fast" || tier === "ultrafast" ? { service_tier: tier } : {};
}
/** How far back the usage overview looks. */
const USAGE_RANGES = [
	"day",
	"week",
	"month"
];
/**
* Whether a value names one of the three windows.
* @param value - any value, typically an untrusted request field.
* @returns true when the value is a window name.
*/
function isUsageRange(value) {
	return typeof value === "string" && USAGE_RANGES.includes(value);
}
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
/** Normalize wire/persisted thinking value (`medium` -> `med`). */
function normalizeSpotlightThinking(value) {
	if (value === "low" || value === "med" || value === "high" || value === "max") return value;
	if (value === "medium") return "med";
}
/** Whether a {@link SpotlightReason} keeps the line visible. */
function reasonShows(reason) {
	return reason === "a" || reason === "s" || reason === "n" || reason === "c";
}
/** Settings-page and trace routes for Spotlight. */
const SPOTLIGHT_PATH = "/neartoken/spotlight";
const SPOTLIGHT_PROBE_PATH = "/neartoken/spotlight/probe";
const SPOTLIGHT_TRACE_PATH = "/neartoken/spotlight/trace";
/** Per-session billing ledger read by the composer dock control. */
const BILLING_PATH = "/neartoken/billing";
//#endregion
//#region src/host/topup.ts
/** The site's top-up info endpoint. */
const TOPUP_INFO_PATH = "/api/dsh/device/topup/info";
/** The site's order endpoint. */
const TOPUP_PATH = "/api/dsh/device/topup";
/** A refused top-up request, tagged with the reason the page renders. */
var NearTokenTopupError = class extends Error {
	/** What the page should offer instead of a payment button. */
	reason;
	/** What the site said, when it said anything. */
	siteMessage;
	/**
	* @param reason - which failure this is.
	* @param siteMessage - the site's own wording, when it sent one.
	*/
	constructor(reason, siteMessage) {
		super(siteMessage === void 0 ? reason : siteMessage);
		this.name = "NearTokenTopupError";
		this.reason = reason;
		this.siteMessage = siteMessage;
	}
};
/**
* Read the `GET /api/dsh/device/topup/info` answer.
* @param body - the parsed JSON envelope.
* @returns the offer, or undefined when the site refused.
*/
function parseTopupInfo(body) {
	if (body.success !== true) return void 0;
	const data = asObject$2(body.data);
	if (data === void 0) return void 0;
	const methods = [];
	if (Array.isArray(data.pay_methods)) for (const entry of data.pay_methods) {
		const method = asObject$2(entry);
		const type = typeof method?.type === "string" ? method.type : void 0;
		const name = typeof method?.name === "string" ? method.name : void 0;
		if (type !== void 0 && name !== void 0) methods.push({
			type,
			name
		});
	}
	const options = [];
	if (Array.isArray(data.amount_options)) {
		for (const option of data.amount_options) if (typeof option === "number") options.push(option);
	}
	return {
		enabled: data.enable_online_topup === true,
		minTopup: typeof data.min_topup === "number" ? data.min_topup : 0,
		amountOptions: options,
		methods
	};
}
/**
* Read one order answer.
* @param body - the parsed JSON envelope.
* @returns the order number and the site-relative checkout link.
*/
function parseTopupOrder(body) {
	if (body.success !== true) return void 0;
	const data = asObject$2(body.data);
	const tradeNo = typeof data?.trade_no === "string" ? data.trade_no : void 0;
	const payUrl = typeof data?.pay_url === "string" ? data.pay_url : void 0;
	if (tradeNo === void 0 || payUrl === void 0) return void 0;
	return {
		tradeNo,
		payUrl
	};
}
/**
* Turn a refused envelope into the error the page renders.
* @param body - the parsed JSON envelope that carried success: false.
* @returns the tagged refusal.
*/
function refusal(body) {
	const code = typeof body.code === "string" ? body.code : "";
	const message = typeof body.message === "string" ? body.message : void 0;
	if (code === "DSH_TOKEN_REQUIRED") return new NearTokenTopupError("not-dsh", message);
	if (body.success === void 0) return new NearTokenTopupError("unavailable", message);
	return new NearTokenTopupError("refused", message);
}
/**
* Ask the site what it offers.
* @param baseURL - site root without a trailing slash.
* @param key - the stored relay key.
* @returns the offer.
* @throws {NearTokenTopupError} when the site refused or could not be reached.
*/
async function nearTokenTopupInfo(baseURL, key) {
	let body;
	try {
		body = await callNewApiBody({
			baseURL,
			sessionToken: key,
			path: TOPUP_INFO_PATH,
			method: "GET"
		});
	} catch (error) {
		throw new NearTokenTopupError("unreachable", error instanceof NewApiError ? error.message : void 0);
	}
	const info = parseTopupInfo(body);
	if (info === void 0) throw refusal(body);
	return info;
}
/**
* Start one order.
* @param baseURL - site root without a trailing slash.
* @param key - the stored relay key.
* @param amount - the amount the user picked.
* @param paymentMethod - one method type from {@link NearTokenTopupInfo}.
* @returns the order number and the site-relative checkout link.
* @throws {NearTokenTopupError} when the site refused or could not be reached.
*/
async function nearTokenCreateTopup(baseURL, key, amount, paymentMethod) {
	let body;
	try {
		body = await callNewApiBody({
			baseURL,
			sessionToken: key,
			path: TOPUP_PATH,
			method: "POST",
			body: {
				amount,
				payment_method: paymentMethod
			}
		});
	} catch (error) {
		throw new NearTokenTopupError("unreachable", error instanceof NewApiError ? error.message : void 0);
	}
	const order = parseTopupOrder(body);
	if (order === void 0) throw refusal(body);
	return order;
}
//#endregion
//#region src/host/usage.ts
/** The relay-key-readable usage endpoint, below the site root. */
const DEVICE_USAGE_PATH = "/api/dsh/device/usage";
/** One non-empty string member, or undefined. */
function text$2(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/** One finite, non-negative number, or undefined. */
function amount(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
}
/**
* Print one money value the way the site's dashboard does.
* @param value - the amount in the site's display currency.
* @param symbol - the symbol the site prints it with.
* @returns the amount with its symbol.
*/
function moneyText(value, symbol) {
	return `${symbol}${value.toFixed(2)}`;
}
/**
* Read one model row.
* @param value - one member of the site's `models` array, or of a bucket's.
* @param format - how the site prints money.
* @returns the row, or undefined when it does not name a model.
*/
function asModel(value, format) {
	const record = asObject$2(value);
	const model = text$2(record?.model);
	if (model === void 0) return void 0;
	return {
		model,
		tokens: amount(record?.tokens) ?? 0,
		cost: format.value(amount(record?.quota) ?? 0)
	};
}
/**
* Read the site's list of rows, dropping the entries that are not ones.
* @param value - the site's array member.
* @param read - turns one member into a row, or undefined.
* @returns the rows, in the site's order.
*/
function asList(value, read) {
	const rows = [];
	if (!Array.isArray(value)) return rows;
	for (const item of value) {
		const row = read(item);
		if (row !== void 0) rows.push(row);
	}
	return rows;
}
/**
* Read one bucket row.
* @param value - one member of the site's `buckets` array.
* @param format - how the site prints money.
* @returns the bucket, or undefined when it does not carry a timestamp.
*/
function asBucket(value, format) {
	const record = asObject$2(value);
	const timestamp = amount(record?.timestamp);
	if (timestamp === void 0) return void 0;
	return {
		timestamp,
		models: asList(record?.models, (item) => asModel(item, format))
	};
}
/**
* Read one window of the account's usage.
* @param read - the site root, the key, the balance, and the money format.
* @param range - the window to read.
* @returns the window, or why there is none to draw.
*/
async function readUsage(read, range) {
	let body;
	try {
		body = await callNewApiBody({
			baseURL: read.baseURL,
			path: `${DEVICE_USAGE_PATH}?range=${range}`,
			method: "GET",
			sessionToken: read.apiKey
		});
	} catch (_error) {
		return {
			available: false,
			reason: "unreachable"
		};
	}
	const data = asObject$2(body.data);
	const start = amount(data?.start_timestamp);
	const end = amount(data?.end_timestamp);
	const bucketSeconds = amount(data?.bucket_seconds);
	if (body.success !== true || data === void 0 || start === void 0 || end === void 0 || bucketSeconds === void 0 || bucketSeconds <= 0) return {
		available: false,
		reason: "unsupported"
	};
	return {
		available: true,
		range,
		start,
		end,
		bucketSeconds,
		currency: read.format.symbol,
		spent: moneyText(read.format.value(amount(data.quota) ?? 0), read.format.symbol),
		balance: read.balance,
		tokens: amount(data.tokens) ?? 0,
		models: asList(data.models, (item) => asModel(item, read.format)),
		buckets: asList(data.buckets, (item) => asBucket(item, read.format))
	};
}
//#endregion
//#region src/host/account.ts
/**
* The NearToken account: one device authorization at a time, its poll loop, and
* the stored key that a finished authorization leaves behind.
*
* The plugin never sees a password. {@link begin} asks the site for a code, the
* human signs in on the site's own page, and this class polls until the site
* hands back the key it minted — which is then the only thing written to the
* credential store, under `<apiKeyRef>` (default `NEARTOKEN_API_KEY`).
*
* @module
*/
/** How the site's confirmation page names this plugin. */
const CLIENT_NAME = "DSH 插件";
/** Name the site gives the token it mints, until an answer says otherwise. */
const DEFAULT_TOKEN_NAME = "DSH";
/** How long one `/api/status` currency lookup stays fresh. */
const CURRENCY_TTL_MS = 3e5;
/**
* How often the wallet facts are re-read while a key is stored. Five minutes
* matches how stale the card's money numbers may look on an open settings page.
*/
const WALLET_REFRESH_MS = 3e5;
/** The live wallet read: quota, spent quota, and the per-group vouchers. */
const DEVICE_WALLET_PATH = "/api/dsh/device/wallet";
/** Extra wait added after the site answers `slow_down`. */
const SLOW_DOWN_PENALTY_MS = 2e3;
/**
* File the granted account facts are kept in, inside the profile.
*
* The site's dashboard endpoints authenticate a browser session, not the relay
* key this plugin holds, so the numbers cannot be read again afterwards. They
* arrive exactly once — in the grant that minted the key — and are recorded
* here so a restart still shows whose account this is.
*/
const SNAPSHOT_FILE = "neartoken-account.json";
/** One non-empty string member, or undefined. */
function text$1(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/** One finite number member, or undefined. */
function num(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/**
* Read one settled usage record as the site returns it, from either the single
* or the batch endpoint.
* @returns the receipt, or `undefined` when the record carries no `quota`.
*/
function receiptOf(data) {
	const quota = num(data?.quota);
	if (quota === void 0) return void 0;
	const group = text$1(data?.group);
	const groupRatio = num(data?.group_ratio);
	const frtMs = num(data?.frt_ms);
	const completionTokens = num(data?.completion_tokens);
	const useTime = num(data?.use_time);
	return {
		quota,
		...group !== void 0 ? { group } : {},
		...groupRatio !== void 0 && groupRatio > 0 ? { groupRatio } : {},
		...frtMs !== void 0 && frtMs > 0 ? { frtMs } : {},
		...completionTokens !== void 0 && completionTokens > 0 ? { completionTokens } : {},
		...useTime !== void 0 && useTime > 0 ? { useTime } : {}
	};
}
/**
* The money one quota amount is worth, in the site's display currency.
* @param quota - the raw quota units.
* @param currency - the site's formatting facts.
* @returns the unrounded value.
*/
function moneyValue(quota, currency) {
	const base = currency.quotaPerUnit > 0 ? quota / currency.quotaPerUnit : quota;
	return currency.display && currency.rate > 0 ? base * currency.rate : base;
}
/**
* The symbol the site prints amounts with.
* @param currency - the site's formatting facts.
* @returns the symbol.
*/
function moneySymbol(currency) {
	return currency.display ? "￥" : "$";
}
/**
* Format one quota amount the way the site's dashboard shows it.
* @param quota - the raw quota units.
* @param currency - the site's formatting facts.
* @returns the amount with its symbol.
*/
function money(quota, currency) {
	return `${moneySymbol(currency)}${moneyValue(quota, currency).toFixed(2)}`;
}
/**
* Project one dashboard user object onto the card's fields.
* @param user - the `user` a grant carried, or `/api/user/self`'s data.
* @param currency - the site's formatting facts.
* @returns the account summary; empty strings where the site omitted a field.
*/
function summarize(user, currency) {
	const username = text$1(user?.username) ?? "";
	return {
		username,
		displayName: text$1(user?.display_name) ?? username,
		group: text$1(user?.group) ?? "",
		balance: money(num(user?.quota) ?? 0, currency),
		used: money(num(user?.used_quota) ?? 0, currency)
	};
}
/**
* Read one stored snapshot back into the card's fields.
* @param record - the parsed snapshot file.
* @returns the summary, or undefined when the file is not one.
*/
function asSummary(record) {
	const fields = [
		"username",
		"displayName",
		"group",
		"balance",
		"used"
	];
	const read = [];
	for (const field of fields) {
		const value = record[field];
		if (typeof value !== "string") return void 0;
		read.push(value);
	}
	const [username, displayName, group, balance, used] = read;
	const summary = {
		username,
		displayName,
		group,
		balance,
		used
	};
	const vouchers = asVouchers(record.vouchers);
	return vouchers === void 0 ? summary : {
		...summary,
		vouchers
	};
}
/**
* Read stored vouchers back, dropping every entry that is not one.
* @param value - the snapshot's `vouchers` member.
* @returns the vouchers, or undefined when the snapshot carries none (a grant
* wrote it, or an older plugin version did).
*/
function asVouchers(value) {
	if (!Array.isArray(value)) return void 0;
	const vouchers = [];
	for (const item of value) {
		const credit = asObject$2(item);
		const group = text$1(credit?.group);
		const amount = text$1(credit?.amount);
		if (group === void 0 || amount === void 0) continue;
		vouchers.push({
			group,
			groupId: num(credit?.groupId) ?? 0,
			amount
		});
	}
	return vouchers;
}
/**
* Render one attempt as the browser-facing pending record.
* @param grant - the attempt's site-issued codes.
* @returns the record the settings page shows.
*/
function pendingOf(grant) {
	return {
		userCode: grant.userCode,
		verificationUri: grant.verificationUri,
		verificationUriComplete: grant.verificationUriComplete,
		expiresAt: grant.expiresAt
	};
}
/**
* Wait, unless the attempt is withdrawn first.
* @param ms - how long to wait.
* @param signal - withdraws the wait.
* @returns after the wait elapses or the signal fires.
*/
function sleep(ms, signal) {
	return new Promise((resolve) => {
		const finish = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", finish);
			resolve();
		};
		const timer = setTimeout(finish, ms);
		signal.addEventListener("abort", finish, { once: true });
	});
}
/**
* Render one thrown value as the message the settings page shows.
* @param error - whatever the attempt threw.
* @returns the error's own message for a typed failure, its text otherwise.
*/
function messageOf(error) {
	if (error instanceof HarnessError) return error.message;
	return error instanceof Error ? error.message : String(error);
}
/** The NearToken account, one instance per plugin mount. */
var NearTokenAccount = class {
	ctx;
	site;
	onGranted;
	client;
	/** The authorization being polled, while one is. */
	attempt;
	/** Account facts obtained by the last grant in this process. */
	summary;
	/** The read that restores those facts from the stored key, while one is running. */
	summaryLoad;
	/** The last snapshot write, so two of them never race on one file. */
	summaryWrite = Promise.resolve();
	/** The site-side token name behind the stored key. */
	tokenName = DEFAULT_TOKEN_NAME;
	/** Why the last attempt ended without a key. */
	error;
	/** Cached `/api/status` currency facts. */
	currency;
	/** Most recent balance reported by a per-request receipt. */
	latestBalance;
	/** Incremented on credential changes to ignore stale receipt responses. */
	generation = 0;
	/**
	* @param ctx - the owning plugin context, for the credentials service.
	* @param site - site root and the API key reference.
	* @param onGranted - called once a key has been stored, so the provider route can mount.
	*/
	constructor(ctx, site, onGranted) {
		this.ctx = ctx;
		this.site = site;
		this.onGranted = onGranted;
		this.client = new DeviceAuthorizationClient(site.baseURL);
	}
	/**
	* Whether an API key is stored, i.e. whether the provider route can serve.
	* @returns true when the credential resolves to a non-empty value.
	*/
	async configured() {
		return await this.read(this.site.apiKeyRef()) !== void 0;
	}
	/** Read the stored relay API key, or undefined when disconnected. */
	async storedKey() {
		return await this.read(this.site.apiKeyRef());
	}
	/** Latest known account balance string (prefers live receipt updates). */
	get balance() {
		return this.latestBalance ?? this.summary?.balance;
	}
	/** Format one raw quota amount with four decimal places for per-request billing. */
	formatCost(quota) {
		if (quota === void 0) return void 0;
		const info = this.currency?.info ?? {
			quotaPerUnit: 1,
			rate: 1,
			display: false
		};
		if (info.quotaPerUnit <= 0) return `${quota.toLocaleString("en-US")} quota`;
		return `${moneySymbol(info)}${moneyValue(quota, info).toFixed(4)}`;
	}
	/**
	* Fetch one request's settled usage receipt from `/api/usage/token/request/:requestId`.
	* Also refreshes {@link balance} when the site includes `user_quota`.
	*/
	async receipt(key, requestId) {
		const generation = this.generation;
		try {
			const body = await callNewApiBody({
				baseURL: this.site.baseURL(),
				path: `/api/usage/token/request/${encodeURIComponent(requestId)}`,
				method: "GET",
				sessionToken: key
			});
			if (generation !== this.generation || body.success !== true) return void 0;
			const data = asObject$2(body.data);
			await this.noteRemaining(num(asObject$2(data?.user_quota)?.total_available), generation);
			return receiptOf(data);
		} catch {
			return;
		}
	}
	/**
	* Fetch the receipts of many requests with one `POST /api/usage/token/requests`.
	* Ids the site has not settled yet are absent from the result. Also refreshes
	* {@link balance} when the site includes `user_quota`.
	* @returns the receipts by request id; `'unsupported'` when the site has no
	*   batch endpoint (the caller then reads them one by one); `undefined` when the
	*   site could not be reached.
	*/
	async receipts(key, requestIds) {
		const generation = this.generation;
		let body;
		try {
			body = await callNewApiBody({
				baseURL: this.site.baseURL(),
				path: "/api/usage/token/requests",
				method: "POST",
				sessionToken: key,
				body: { request_ids: requestIds }
			});
		} catch (error) {
			return error instanceof NewApiError && error.code === "NEW_API_UNREACHABLE" ? void 0 : "unsupported";
		}
		if (generation !== this.generation) return void 0;
		const data = asObject$2(body.data);
		const items = data?.items;
		if (body.success !== true || !Array.isArray(items)) return "unsupported";
		const found = /* @__PURE__ */ new Map();
		for (const item of items) {
			const entry = asObject$2(item);
			const id = text$1(entry?.request_id);
			const receipt = receiptOf(entry);
			if (id !== void 0 && receipt !== void 0) found.set(id, receipt);
		}
		await this.noteRemaining(num(asObject$2(data?.user_quota)?.total_available), generation);
		return found;
	}
	/**
	* Take the balance a usage read or echo reports, in raw quota units.
	* @param remaining - the site's `total_available`.
	* @param generation - the credential generation the read belongs to; a newer one drops it.
	*/
	async noteRemaining(remaining, generation = this.generation) {
		if (remaining === void 0) return;
		const info = await this.currencyInfo().catch(() => void 0);
		if (info === void 0 || generation !== this.generation) return;
		this.latestBalance = money(remaining, info);
	}
	/**
	* Read the site's top-up offer with the stored key.
	*
	* The site answers this only for a key its own device-authorization flow
	* minted, so a key pasted in from elsewhere is a reason the page can act on
	* rather than a bug.
	* @returns the amount ladder, the floor and the enabled gateway methods.
	* @throws {NearTokenTopupError} when the key is missing, refused, or the site is unreachable.
	*/
	async topupInfo() {
		const key = await this.read(this.site.apiKeyRef());
		if (key === void 0) throw new NearTokenTopupError("not-dsh");
		return await nearTokenTopupInfo(this.site.baseURL(), key);
	}
	/**
	* Start one top-up order.
	* @param amount - the amount the user picked, in the site's display currency.
	* @param paymentMethod - one gateway type from {@link topupInfo}.
	* @returns the order number and the site-relative checkout link.
	* @throws {NearTokenTopupError} when the key is missing, refused, or the site is unreachable.
	*/
	async createTopup(amount, paymentMethod) {
		const key = await this.read(this.site.apiKeyRef());
		if (key === void 0) throw new NearTokenTopupError("not-dsh");
		return await nearTokenCreateTopup(this.site.baseURL(), key, amount, paymentMethod);
	}
	/**
	* Read the state the settings page draws: the key state, the account, and any
	* authorization still waiting for its human.
	* @returns the current status.
	*/
	async status() {
		const configured = await this.configured();
		if (configured) await this.loadSummary();
		const attempt = this.attempt;
		const pending = attempt !== void 0 && attempt.grant.expiresAt > Date.now() ? pendingOf(attempt.grant) : void 0;
		return {
			configured,
			baseURL: this.site.baseURL(),
			tokenName: this.tokenName,
			...configured && this.summary !== void 0 ? { account: this.summary } : {},
			...pending === void 0 ? {} : { pending },
			...this.error === void 0 ? {} : { error: this.error }
		};
	}
	/**
	* Keep the card's money facts live: while a key is stored, re-read the site's
	* wallet endpoint on a fixed cadence, starting immediately.
	*
	* The grant that minted the key carried the account facts exactly once, and
	* wallet balances move with every billed request and every rebate — without
	* this the card would freeze at the moment of authorization forever.
	* @param intervalMs - cadence of one wallet read.
	*/
	startWalletRefresh(intervalMs = WALLET_REFRESH_MS) {
		this.ctx.effect(() => {
			const timer = setInterval(() => {
				this.refreshWallet();
			}, intervalMs);
			return () => {
				clearInterval(timer);
			};
		}, "neartoken: wallet refresh");
		this.refreshWallet();
	}
	/**
	* Read the wallet once: balance, spent quota, and every per-group voucher,
	* formatted in the site's own display currency.
	*
	* A site that does not serve the endpoint yet (or one that cannot be reached)
	* keeps the last known facts: a refresh must never cost the card its numbers.
	* @returns after the read settles, either way.
	*/
	async refreshWallet() {
		const key = await this.read(this.site.apiKeyRef());
		if (key === void 0) return;
		let body;
		try {
			body = await callNewApiBody({
				baseURL: this.site.baseURL(),
				path: DEVICE_WALLET_PATH,
				method: "GET",
				sessionToken: key
			});
		} catch (_error) {
			return;
		}
		if (body.success !== true) return;
		const data = asObject$2(body.data);
		const quota = num(data?.quota);
		const used = num(data?.used_quota);
		const credits = Array.isArray(data?.group_credits) ? data.group_credits : [];
		if (quota === void 0 && used === void 0 && credits.length === 0) return;
		await this.loadSummary();
		const summary = this.summary;
		if (summary === void 0) return;
		let currency;
		try {
			currency = await this.currencyInfo();
		} catch (_error) {
			currency = {
				quotaPerUnit: 1,
				rate: 1,
				display: false
			};
		}
		const vouchers = [];
		for (const item of credits) {
			const credit = asObject$2(item);
			const group = text$1(credit?.group);
			const amount = num(credit?.amount);
			if (group === void 0 || amount === void 0 || amount <= 0) continue;
			vouchers.push({
				group,
				groupId: num(credit?.group_id) ?? 0,
				amount: money(amount, currency)
			});
		}
		this.summary = {
			...summary,
			...quota !== void 0 ? { balance: money(quota, currency) } : {},
			...used !== void 0 ? { used: money(used, currency) } : {},
			vouchers
		};
		await this.persistSummary();
	}
	/**
	* The site's money format: the symbol its amounts carry, and the value one raw
	* quota unit is worth.
	*
	* The usage endpoint answers quota units, so the overview's amounts are scaled
	* here — the same facts the wallet card prints with, so the two blocks can
	* never disagree about what a number costs.
	* @returns the symbol and the conversion.
	*/
	async moneyFormat() {
		let currency;
		try {
			currency = await this.currencyInfo();
		} catch (_error) {
			currency = {
				quotaPerUnit: 1,
				rate: 1,
				display: false
			};
		}
		return {
			symbol: moneySymbol(currency),
			value: (quota) => moneyValue(quota, currency)
		};
	}
	/**
	* Read one window of the account's usage: what it spent, how many tokens it
	* billed, and the per-model series the overview stacks by model.
	* @param range - the window to read.
	* @returns the window, or why there is none to draw.
	*/
	async usage(range) {
		const key = await this.read(this.site.apiKeyRef());
		if (key === void 0) return {
			available: false,
			reason: "unreachable"
		};
		await this.loadSummary();
		return await readUsage({
			baseURL: this.site.baseURL(),
			apiKey: key,
			balance: this.summary?.balance ?? "",
			format: await this.moneyFormat()
		}, range);
	}
	/**
	* Start an authorization, or report the one already running.
	* @param affiliateCode - invite code a referring page left on the browser
	* window; forwarded so the site's own sign-up pages can bind the inviter.
	* An authorization already running keeps the code it was started with.
	* @returns the codes the human needs, or why the site refused to issue them.
	*/
	async begin(affiliateCode) {
		const running = this.attempt;
		if (running !== void 0 && running.grant.expiresAt > Date.now()) return {
			status: "pending",
			pending: pendingOf(running.grant)
		};
		this.stop();
		this.error = void 0;
		try {
			const grant = await this.client.authorize(CLIENT_NAME, affiliateCode);
			const attempt = {
				grant,
				controller: new AbortController()
			};
			this.attempt = attempt;
			this.pollUntilSettled(attempt);
			return {
				status: "pending",
				pending: pendingOf(grant)
			};
		} catch (error) {
			this.error = messageOf(error);
			return {
				status: "failed",
				message: this.error
			};
		}
	}
	/**
	* Abandon the authorization in progress.
	* @returns after the poll loop stops; the site's own record expires on its own.
	*/
	async cancel() {
		this.stop();
		this.error = void 0;
	}
	/**
	* Forget the stored key, and tell the site to revoke it.
	*
	* The revocation is best-effort: the credential this plugin holds is gone the
	* moment this resolves, and a site that cannot be reached must not leave the
	* user connected here.
	* @returns after the credential record is removed.
	*/
	async signOut() {
		this.stop();
		this.summary = void 0;
		this.error = void 0;
		await this.forgetSummary();
		const key = await this.read(this.site.apiKeyRef());
		await this.clear(this.site.apiKeyRef());
		this.generation += 1;
		this.latestBalance = void 0;
		if (key !== void 0) this.client.revoke(key).catch(() => {});
	}
	/**
	* Poll the site until the human decides, the attempt expires, or it is withdrawn.
	* @param attempt - the authorization to poll.
	*/
	async pollUntilSettled(attempt) {
		let delay = attempt.grant.intervalMs;
		while (!attempt.controller.signal.aborted) {
			await sleep(delay, attempt.controller.signal);
			if (attempt.controller.signal.aborted) return;
			if (Date.now() > attempt.grant.expiresAt) {
				this.settle(attempt, "授权已超时，请重新发起。");
				return;
			}
			let outcome;
			try {
				outcome = await this.client.poll(attempt.grant.deviceCode);
			} catch (error) {
				this.settle(attempt, messageOf(error));
				return;
			}
			if (attempt.controller.signal.aborted) return;
			switch (outcome.status) {
				case "pending": continue;
				case "slow-down":
					delay += SLOW_DOWN_PENALTY_MS;
					continue;
				case "denied":
					this.settle(attempt, "站点上拒绝了本次授权。");
					return;
				case "expired":
					this.settle(attempt, "授权已超时，请重新发起。");
					return;
				case "granted":
					await this.commit(attempt, outcome);
					return;
			}
		}
	}
	/**
	* Store a granted key and announce the provider route.
	* @param attempt - the authorization that was granted.
	* @param outcome - the grant, with the key and the account it belongs to.
	*/
	async commit(attempt, outcome) {
		try {
			await this.write(this.site.apiKeyRef(), outcome.accessToken);
			this.generation += 1;
			this.latestBalance = void 0;
		} catch (error) {
			this.settle(attempt, messageOf(error));
			return;
		}
		this.tokenName = outcome.tokenName;
		try {
			this.summary = summarize(outcome.user, await this.currencyInfo());
		} catch (_error) {
			this.summary = summarize(outcome.user, {
				quotaPerUnit: 1,
				rate: 1,
				display: false
			});
		}
		await this.persistSummary();
		this.clearAttempt(attempt);
		this.error = void 0;
		this.onGranted();
	}
	/**
	* End one attempt with a message for the page.
	* @param attempt - the attempt that ended.
	* @param message - why it ended without a key.
	*/
	settle(attempt, message) {
		this.error = message;
		this.clearAttempt(attempt);
	}
	/**
	* Retire one attempt if it is still the current one.
	* @param attempt - the attempt to retire.
	*/
	clearAttempt(attempt) {
		if (this.attempt === attempt) this.attempt = void 0;
	}
	/** Withdraw whatever attempt is running. */
	stop() {
		const attempt = this.attempt;
		this.attempt = void 0;
		attempt?.controller.abort();
	}
	/**
	* Restore the card's facts for a key that was stored before this process.
	*
	* One read per process: a grant fills the summary itself, and the settings
	* page asks for the status on every poll while an authorization waits, so a
	* second concurrent read would only repeat the first.
	* @returns after the read settles, whether or not it found anything.
	*/
	async loadSummary() {
		if (this.summary !== void 0) return;
		if (this.summaryLoad !== void 0) return this.summaryLoad;
		this.summaryLoad = this.restoreSummary().finally(() => {
			this.summaryLoad = void 0;
		});
		return this.summaryLoad;
	}
	/** Where the account snapshot lives, when the composition exposes a profile. */
	snapshotPath() {
		const profile = this.ctx.get("profileContext");
		return typeof profile?.home === "string" ? join(profile.home, SNAPSHOT_FILE) : void 0;
	}
	/** Read the snapshot a previous process recorded when the grant arrived. */
	async restoreSummary() {
		const path = this.snapshotPath();
		if (path === void 0) return;
		let raw;
		try {
			raw = await readFile(path, "utf8");
		} catch (error) {
			if (error.code !== "ENOENT") this.ctx.logger.warn("neartoken: could not read the stored account facts", error);
			return;
		}
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch (_error) {
			return;
		}
		const record = asObject$2(parsed);
		const summary = record === void 0 ? void 0 : asSummary(record);
		if (summary !== void 0) this.summary = summary;
	}
	/**
	* Record the facts a grant carried, so they outlive this process.
	*
	* A grant and a wallet read can both want to store the card within the same
	* tick, so writes are queued behind one another and each lands atomically: a
	* reader (a restarted process) must never open a half-written file.
	* @returns after this write landed, or was found unnecessary.
	*/
	persistSummary() {
		const write = this.summaryWrite.then(async () => {
			const path = this.snapshotPath();
			const summary = this.summary;
			if (path === void 0 || summary === void 0) return;
			const staging = `${path}.tmp`;
			try {
				await writeFile(staging, JSON.stringify(summary), "utf8");
				await rename(staging, path);
			} catch (error) {
				this.ctx.logger.warn("neartoken: could not store the account facts", error);
			}
		});
		this.summaryWrite = write;
		return write;
	}
	/**
	* Drop the snapshot once the key it describes is gone.
	* @returns after the file is gone, behind any write still queued.
	*/
	forgetSummary() {
		const remove = this.summaryWrite.then(async () => {
			const path = this.snapshotPath();
			if (path === void 0) return;
			try {
				await unlink(path);
			} catch (error) {
				if (error.code !== "ENOENT") this.ctx.logger.warn("neartoken: could not remove the stored account facts", error);
			}
		});
		this.summaryWrite = remove;
		return remove;
	}
	/** Read one credential reference, or undefined when nothing is stored. */
	async read(ref) {
		const credentials = this.ctx.get("credentials");
		if (credentials === void 0) return void 0;
		return text$1((await credentials.resolve(credentialRef(ref)))?.value);
	}
	/** Write one credential reference. */
	async write(ref, value) {
		const credentials = this.ctx.get("credentials");
		if (credentials === void 0) throw new NewApiError(`NearToken: this composition mounts no credentials service, so ${ref} has nowhere to go`, "NO_CREDENTIAL_STORE");
		await credentials.set(credentialRef(ref), value);
	}
	/** Remove one credential reference. */
	async clear(ref) {
		const credentials = this.ctx.get("credentials");
		if (credentials === void 0) return;
		await credentials.unset(credentialRef(ref));
	}
	/**
	* The cached currency facts, read from the site when the cache is cold.
	* @returns the formatting facts.
	* @throws {NewApiError} when a cold read fails.
	*/
	async currencyInfo() {
		const cached = this.currency;
		if (cached !== void 0 && Date.now() - cached.at < CURRENCY_TTL_MS) return cached.info;
		const data = asObject$2(await callNewApiBody({
			baseURL: this.site.baseURL(),
			path: "/api/status",
			method: "GET"
		}).then((body) => body.data));
		const info = {
			quotaPerUnit: num(data?.quota_per_unit) ?? 1,
			rate: num(data?.usd_exchange_rate) ?? 1,
			display: data?.display_in_currency === true
		};
		this.currency = {
			at: Date.now(),
			info
		};
		return info;
	}
};
//#endregion
//#region src/client-identity.ts
/**
* The plugin's own identity on every request it sends to the site.
*
* Two headers tell the gateway who spoke. `x-dsh-client` is static — the
* plugin and the version that built the request — so the site's usage log can
* mark a record as coming from DSH. `x-dsh-session-id` repeats the harness
* session, which is what lets a sticky-session rule pin one conversation to one
* upstream channel (the same reason `sessionKeyOf` repeats it in the body, see
* `host/session-key.ts`).
*
* The module sits at the package top level on purpose: `../package.json`
* resolves to the package root both from this file in the source tree and from
* the bundled `lib/index.js`, so the version can never be hand-copied and
* drift (the same arrangement as `@deepseek-ai/dsh-llm`'s attribution).
*
* @module
*/
const { version } = createRequire(import.meta.url)("../package.json");
/** The value `x-dsh-client` carries on every request. */
const CLIENT = `dsh-neartoken/${version}`;
/**
* What a legal header value looks like: printable ASCII, no control characters,
* no newlines, bounded length.
*
* A session id that fails this is dropped rather than sent: undici validates
* header values as ByteString, so one non-ASCII character throws and takes the
* whole request down with it.
*/
const HEADER_VALUE = /^[\x20-\x7E]{1,200}$/;
/**
* The identity headers one request to the site carries.
* @param sessionId - the harness session, when the call has one.
* @returns `x-dsh-client` always; `x-dsh-session-id` only for a legal session id.
*/
function clientHeaders(sessionId) {
	const headers = { "x-dsh-client": CLIENT };
	if (sessionId !== void 0 && HEADER_VALUE.test(sessionId)) headers["x-dsh-session-id"] = sessionId;
	return headers;
}
//#endregion
//#region src/host/exa-client.ts
/**
* Exa web search and page fetch against NearToken.
*
* The site serves Exa's own API at `/v1/exa/<endpoint>`: the request body is
* Exa's payload unchanged and the answer is Exa's answer, so this module only
* decides the two things the vendor cannot — which group pays for the call, and
* how much of one page may reach the model's context. Billing is decided by the
* endpoint: `/v1/exa/search` is priced under `exa-search`, `/v1/exa/contents`
* under `exa-contents`, and neither request carries a model name.
*
* @module
*/
/** Billing model the site prices one search under. */
const EXA_SEARCH_MODEL = "exa-search";
/** Billing model the site prices one page fetch under. */
const EXA_CONTENTS_MODEL = "exa-contents";
/** Relay path of one Exa endpoint, below the site root. */
const SEARCH_PATH = "/v1/exa/search";
const CONTENTS_PATH = "/v1/exa/contents";
/**
* Pick the catalog group one Exa call bills to.
*
* The same billing model can be offered by several groups at different prices,
* and the site routes by the group reference header, so the caller may name one;
* naming none takes the catalog's first offering rather than guessing at a price
* band.
* @param routes - the expanded catalog routes.
* @param model - the billing model this call is priced under.
* @param requested - the group the caller named, when it named one.
* @returns the chosen group and its routing reference.
* @throws {Error} when the site offers no such model, or not in that group.
*/
function resolveExaGroup(routes, model, requested) {
	const offerings = routes.filter((route) => route.model === model);
	const [first] = offerings;
	if (first === void 0) throw new Error(`this site does not offer ${model}: an administrator has to add an Exa channel serving it`);
	if (requested === void 0 || requested === "") return {
		group: first.group,
		...first.groupRef === void 0 ? {} : { groupRef: first.groupRef }
	};
	const hit = offerings.find((route) => route.group === requested);
	if (hit === void 0) {
		const groups = [...new Set(offerings.map((route) => route.group))].join(", ");
		throw new Error(`${model} is not offered in group "${requested}"; groups offering it: ${groups}`);
	}
	return {
		group: hit.group,
		...hit.groupRef === void 0 ? {} : { groupRef: hit.groupRef }
	};
}
/**
* Cut one block of page text at the character budget.
* @param value - the text as the vendor returned it.
* @param maxCharacters - longest text one page may contribute.
* @returns the text, with a marker when it was cut.
*/
function cutAt(value, maxCharacters) {
	const trimmed = value.trim();
	if (trimmed.length <= maxCharacters) return trimmed;
	return `${trimmed.slice(0, maxCharacters).trimEnd()}\n…[cut at ${String(maxCharacters)} characters]`;
}
/**
* Join the excerpt lines Exa returned for one page.
* @param value - the raw `highlights` member.
* @returns one block of excerpts, or undefined when the vendor sent none.
*/
function highlightsOf(value) {
	if (!Array.isArray(value)) return void 0;
	const lines = value.filter((line) => typeof line === "string" && line.trim().length > 0);
	return lines.length === 0 ? void 0 : lines.join("\n…\n");
}
/**
* Read one text member of a vendor object.
* @param value - the raw member.
* @returns the string, or undefined when it is not one.
*/
function textOf$4(value) {
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
/**
* Read one vendor result object into the trimmed shape a tool result carries.
* @param url - the result's URL.
* @param raw - the vendor's result object.
* @param maxCharacters - longest excerpt one hit may contribute.
* @returns the hit, or undefined when the vendor sent no usable excerpt.
*/
function hitOf(url, raw, maxCharacters) {
	const excerpt = highlightsOf(raw.highlights) ?? textOf$4(raw.text) ?? textOf$4(raw.summary);
	const title = textOf$4(raw.title);
	const publishedDate = textOf$4(raw.publishedDate);
	return {
		url,
		...title === void 0 ? {} : { title },
		...publishedDate === void 0 ? {} : { publishedDate },
		...excerpt === void 0 ? {} : { snippet: cutAt(excerpt, maxCharacters) }
	};
}
/**
* Read one vendor contents result into the trimmed shape a tool result carries.
* @param url - the page's URL.
* @param raw - the vendor's result object.
* @param mode - the view that was asked for.
* @param maxCharacters - longest text one page may contribute.
* @returns the page, or undefined when the vendor answered without that view.
*/
function pageOf(url, raw, mode, maxCharacters) {
	const content = mode === "text" ? textOf$4(raw.text) : mode === "summary" ? textOf$4(raw.summary) : highlightsOf(raw.highlights);
	if (content === void 0) return void 0;
	const title = textOf$4(raw.title);
	const publishedDate = textOf$4(raw.publishedDate);
	return {
		url,
		...title === void 0 ? {} : { title },
		...publishedDate === void 0 ? {} : { publishedDate },
		content: cutAt(content, maxCharacters)
	};
}
/**
* Read the message out of a refusal, whichever envelope it uses.
*
* A gateway answers `{"error":{"message":…}}`; Exa itself answers
* `{"error":"…"}` beside its own tag. Both mean the same thing to a caller, so
* one reader serves both rather than making the shape the caller's problem.
* @param body - the parsed refusal body, when it parsed.
* @param status - the HTTP status.
* @param fallback - the raw body text, used when nothing structured was found.
* @returns the message to put in the thrown error.
*/
function refusalMessage(body, status, fallback) {
	if (typeof body === "object" && body !== null) {
		const error = body.error;
		if (typeof error === "string" && error.length > 0) return `HTTP ${String(status)}: ${error}`;
		if (typeof error === "object" && error !== null) {
			const message = textOf$4(error.message);
			if (message !== void 0) return `HTTP ${String(status)}: ${message}`;
		}
		const message = textOf$4(body.message);
		if (message !== void 0) return `HTTP ${String(status)}: ${message}`;
	}
	return `HTTP ${String(status)}: ${fallback.slice(0, 400)}`;
}
/**
* The Exa payload one search sends.
* @param args - the resolved search arguments.
* @returns the vendor body.
*/
function searchBody(args) {
	return {
		query: args.query,
		type: args.type,
		numResults: args.numResults,
		contents: { highlights: { maxCharacters: args.maxCharacters } },
		...args.includeDomains === void 0 || args.includeDomains.length === 0 ? {} : { includeDomains: [...args.includeDomains] },
		...args.excludeDomains === void 0 || args.excludeDomains.length === 0 ? {} : { excludeDomains: [...args.excludeDomains] },
		...args.startPublishedDate === void 0 ? {} : { startPublishedDate: args.startPublishedDate },
		...args.endPublishedDate === void 0 ? {} : { endPublishedDate: args.endPublishedDate }
	};
}
/**
* The Exa payload one page fetch sends.
* @param args - the resolved fetch arguments.
* @returns the vendor body.
*/
function contentsBody(args) {
	return {
		ids: [...args.urls],
		[args.mode]: { maxCharacters: args.maxCharacters }
	};
}
/** Read a parsed JSON answer as one object, or refuse it. */
function asObject$1(value) {
	return typeof value === "object" && value !== null ? value : {};
}
/**
* Read the vendor id of one result, which is its URL on this API.
* @param raw - the vendor's result object.
* @returns the URL, or undefined when the object carries none.
*/
function urlOf(raw) {
	return textOf$4(raw.url) ?? textOf$4(raw.id);
}
/**
* Ask NearToken to search the web through Exa.
*
* One call is one billed search: the site prices it by the search depth and the
* result count the body asks for, so the arguments decide the price before the
* request is sent.
*/
var NearTokenExaClient = class {
	deps;
	/**
	* @param deps - the site root, the key, the catalog, and the time budget.
	*/
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Search the web.
	* @param args - the query, the depth, the result count, and the caller's cancellation.
	* @returns the hits, trimmed to the character budget.
	* @throws {Error} when the site refuses the call or answers without results.
	*/
	async search(args) {
		const { group, groupRef } = resolveExaGroup(await this.deps.routes(), EXA_SEARCH_MODEL, args.group);
		const body = await this.post(SEARCH_PATH, searchBody(args), groupRef, args.signal);
		const results = [];
		const rawResults = body.results;
		if (Array.isArray(rawResults)) for (const entry of rawResults) {
			const raw = asObject$1(entry);
			const url = urlOf(raw);
			if (url === void 0) continue;
			const hit = hitOf(url, raw, args.maxCharacters);
			if (hit !== void 0) results.push(hit);
		}
		const requestId = textOf$4(body.requestId);
		return {
			group,
			...requestId === void 0 ? {} : { requestId },
			results
		};
	}
	/**
	* Fetch pages the caller already has URLs for.
	* @param args - the URLs, the view to read them as, and the caller's cancellation.
	* @returns one page per URL Exa answered, trimmed to the character budget.
	* @throws {Error} when the site refuses the call.
	*/
	async contents(args) {
		const { group, groupRef } = resolveExaGroup(await this.deps.routes(), EXA_CONTENTS_MODEL, args.group);
		const body = await this.post(CONTENTS_PATH, contentsBody(args), groupRef, args.signal);
		const pages = [];
		const rawResults = body.results;
		if (Array.isArray(rawResults)) for (const entry of rawResults) {
			const raw = asObject$1(entry);
			const url = urlOf(raw);
			if (url === void 0) continue;
			const page = pageOf(url, raw, args.mode, args.maxCharacters);
			if (page !== void 0) pages.push(page);
		}
		const requestId = textOf$4(body.requestId);
		return {
			group,
			...requestId === void 0 ? {} : { requestId },
			pages
		};
	}
	/**
	* POST one vendor body to the relay and read the answer.
	* @param path - the relay path of the Exa endpoint.
	* @param body - the vendor payload.
	* @param groupRef - the routing reference of the group that pays, when the site published one.
	* @param external - the caller's cancellation.
	* @returns the parsed answer.
	* @throws {Error} when the call fails, or the site answers something unreadable.
	*/
	async post(path, body, groupRef, external) {
		const timeoutMs = this.deps.timeoutMs();
		const budget = AbortSignal.timeout(timeoutMs);
		const signal = external === void 0 ? budget : AbortSignal.any([external, budget]);
		const key = await this.deps.apiKey();
		const response = await (this.deps.fetch ?? fetch)(`${this.deps.baseURL()}${path}`, {
			method: "POST",
			headers: {
				...attributionHeaders(),
				...clientHeaders(),
				"content-type": "application/json",
				authorization: `Bearer ${key}`,
				...groupRef === void 0 ? {} : { "x-neartoken-group": groupRef }
			},
			body: JSON.stringify(body),
			signal
		}).catch((error) => {
			if (!budget.aborted) throw error;
			throw new Error(`the site did not answer ${path} within ${String(Math.round(timeoutMs / 1e3))}s (exaTimeoutMs); a search is usually a second or two, so the site is probably overloaded`, { cause: error });
		});
		const text = await response.text();
		let parsed;
		try {
			parsed = text.length === 0 ? {} : JSON.parse(text);
		} catch {
			parsed = void 0;
		}
		if (!response.ok) throw new Error(refusalMessage(parsed, response.status, text));
		if (parsed === void 0) throw new Error(`the site answered ${path} with a body that is not JSON: ${text.slice(0, 200)}`);
		return asObject$1(parsed);
	}
};
//#endregion
//#region src/host/exa-tools.ts
/**
* Slack between the call budget and the tool-call deadline.
*
* The harness's timeout policy arms its own deadline and replaces a late result
* with a bare "tool call timed out"; staying a little under it means the model
* usually gets the useful message instead, while an upstream that ignores its
* abort is still caught.
*/
const DEADLINE_MARGIN_MS$2 = 15e3;
/** Deepest search the tool offers: the priced tiers the site's catalog names. */
const SEARCH_TYPES = [
	"auto",
	"lite",
	"deep"
];
/** The views one fetch may ask for. */
const CONTENT_MODES = [
	"highlights",
	"text",
	"summary"
];
/**
* Resolve the group one call bills to.
* @param settings - the operator's stored setting.
* @param requested - the group the caller named, when it named one.
* @returns the group to bill, or undefined to take the catalog's first offering.
*/
function pickExaGroup(settings, requested) {
	if (requested !== void 0 && requested !== "") return requested;
	return settings.group === "" ? void 0 : settings.group;
}
/**
* Bound a caller's result count by the operator's budget.
* @param settings - the operator's stored setting.
* @param requested - the count the caller asked for.
* @returns a count between one and the operator's ceiling.
*/
function boundResultCount(settings, requested) {
	const ceiling = Math.max(1, settings.maxResults);
	if (requested === void 0 || !Number.isFinite(requested)) return ceiling;
	return Math.min(ceiling, Math.max(1, Math.trunc(requested)));
}
/**
* Format one search as the model-facing envelope.
* @param value - the finished search.
* @returns the text block the tool result carries.
*/
function formatSearchOutput(value) {
	const lines = value.results.map((hit, index) => {
		return `${`${String(index + 1)}. ${hit.title ?? hit.url}`}\n   ${[hit.url, hit.publishedDate].filter((part) => part !== void 0).join(" · ")}${hit.snippet === void 0 ? "" : `\n   ${hit.snippet.replaceAll("\n", "\n   ")}`}`;
	});
	return `<group>${value.group}</group>
<results count="${String(value.results.length)}">
${lines.length === 0 ? "No page matched this query." : lines.join("\n")}
</results>`;
}
/**
* Format one page fetch as the model-facing envelope.
* @param value - the finished fetch.
* @returns the text block the tool result carries.
*/
function formatFetchOutput(value) {
	const pages = value.pages.map((page) => {
		const meta = [page.publishedDate].filter((part) => part !== void 0).join(" · ");
		return `<page url="${page.url}"${page.title === void 0 ? "" : ` title="${page.title.replaceAll("\"", "&quot;")}"`}${meta === "" ? "" : ` published="${meta}"`}>
${page.content}
</page>`;
	});
	return `<group>${value.group}</group>
${pages.length === 0 ? "The pages carried no readable content." : pages.join("\n")}`;
}
/** One text block: what both tools answer with. */
function textBlock(text) {
	return [{
		type: "text",
		text
	}];
}
/**
* Register `exa_search` and `exa_fetch`.
* @param ctx - a context carrying `tools`.
* @param deps - the stored setting and the Exa client.
* @returns the disposer that unmounts both tools.
*/
function registerExaTools(ctx, deps) {
	const search = ctx.tools.register(defineTool({
		name: "exa_search",
		description: "Search the web and get the part of each page that answers the query, with its URL. Results are excerpts, not whole pages, so this is the cheap way to find out what exists; follow up with exa_fetch on the URLs worth reading in full. Write the query as the thing you want to find, in natural language; use includeDomains/excludeDomains to pin or drop a site instead of putting site: in the query. The search depth sets the price: lite is cheapest and shallow, auto (the default) handles ordinary questions, deep spends several seconds and dollars on hard research. Each call is billed to the operator's Exa group.",
		parameters: {
			query: {
				type: "string",
				required: true,
				description: "What to find, in natural language."
			},
			numResults: {
				type: "integer",
				description: "How many pages to return; the operator sets the ceiling (default 8)."
			},
			type: {
				type: "string",
				enum: [...SEARCH_TYPES],
				description: "Search depth: lite (cheapest), auto (default, ordinary questions), deep (multi-step research)."
			},
			includeDomains: {
				type: "array",
				items: { type: "string" },
				description: "Only return pages from these domains, e.g. [\"docs.exa.ai\"]."
			},
			excludeDomains: {
				type: "array",
				items: { type: "string" },
				description: "Never return pages from these domains."
			},
			startPublishedDate: {
				type: "string",
				description: "Only pages published after this ISO 8601 date."
			},
			endPublishedDate: {
				type: "string",
				description: "Only pages published before this ISO 8601 date."
			},
			group: {
				type: "string",
				description: "Billing group to use; omit to use the operator's default group."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					group: {
						type: "string",
						required: true,
						description: "Group the call was billed to."
					},
					requestId: {
						type: "string",
						description: "Vendor request id, for tracing one call."
					},
					results: {
						type: "array",
						required: true,
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								url: {
									type: "string",
									required: true
								},
								title: { type: "string" },
								publishedDate: { type: "string" },
								snippet: {
									type: "string",
									description: "Excerpt the vendor selected for this query."
								}
							}
						}
					}
				}
			},
			render: (_args, value) => textBlock(formatSearchOutput(value)),
			presentationMeta: (_args, value) => ({
				group: value.group,
				results: value.results.length
			})
		},
		timeoutMs: deps.timeoutMs() + DEADLINE_MARGIN_MS$2,
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			const settings = deps.settings();
			if (!settings.enabled) throw new Error("Exa web search is off: turn it on in Settings → NearToken → Web search");
			const group = pickExaGroup(settings, args.group);
			return await deps.client.search({
				query: args.query,
				type: SEARCH_TYPES.find((type) => type === args.type) ?? "auto",
				numResults: boundResultCount(settings, args.numResults),
				maxCharacters: settings.maxCharacters,
				...group === void 0 ? {} : { group },
				...args.includeDomains === void 0 ? {} : { includeDomains: args.includeDomains },
				...args.excludeDomains === void 0 ? {} : { excludeDomains: args.excludeDomains },
				...args.startPublishedDate === void 0 ? {} : { startPublishedDate: args.startPublishedDate },
				...args.endPublishedDate === void 0 ? {} : { endPublishedDate: args.endPublishedDate },
				signal: exec.signal
			});
		},
		presentCall(args) {
			return {
				card: "generic",
				title: `Search the web for "${args.query}"`,
				kind: "other",
				rawInput: args.query
			};
		}
	}));
	const fetchTool = ctx.tools.register(defineTool({
		name: "exa_fetch",
		description: "Read pages you already have URLs for and get their text, key excerpts, or a summary. Use it after exa_search when a result matters, or when the user pastes links. Prefer highlights for \"what does this page say about X\"; use text when the whole document matters (it is cut at the operator's character budget), and summary when it is long and only the gist is needed. Each page is billed under the operator's Exa contents group.",
		parameters: {
			urls: {
				type: "array",
				items: { type: "string" },
				required: true,
				description: "Pages to read, as absolute http(s) URLs."
			},
			mode: {
				type: "string",
				enum: [...CONTENT_MODES],
				description: "highlights (default): excerpts relevant to the task; text: the page body; summary: an AI summary."
			},
			group: {
				type: "string",
				description: "Billing group to use; omit to use the operator's default group."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					group: {
						type: "string",
						required: true,
						description: "Group the call was billed to."
					},
					requestId: {
						type: "string",
						description: "Vendor request id, for tracing one call."
					},
					pages: {
						type: "array",
						required: true,
						items: {
							type: "object",
							additionalProperties: false,
							properties: {
								url: {
									type: "string",
									required: true
								},
								title: { type: "string" },
								publishedDate: { type: "string" },
								content: {
									type: "string",
									required: true,
									description: "The requested view of the page."
								}
							}
						}
					}
				}
			},
			render: (_args, value) => textBlock(formatFetchOutput(value)),
			presentationMeta: (_args, value) => ({
				group: value.group,
				pages: value.pages.length
			})
		},
		timeoutMs: deps.timeoutMs() + DEADLINE_MARGIN_MS$2,
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			const settings = deps.settings();
			if (!settings.enabled) throw new Error("Exa web search is off: turn it on in Settings → NearToken → Web search");
			const urls = args.urls.filter((url) => /^https?:\/\//i.test(url));
			if (urls.length === 0) throw new Error("exa_fetch needs at least one absolute http(s) URL");
			const group = pickExaGroup(settings, args.group);
			return await deps.client.contents({
				urls,
				mode: CONTENT_MODES.find((mode) => mode === args.mode) ?? "highlights",
				maxCharacters: settings.maxCharacters,
				...group === void 0 ? {} : { group },
				signal: exec.signal
			});
		},
		presentCall(args) {
			return {
				card: "generic",
				title: `Read ${String(args.urls.length)} page${args.urls.length === 1 ? "" : "s"}`,
				kind: "other",
				rawInput: args.urls.join("\n")
			};
		}
	}));
	return () => {
		search();
		fetchTool();
	};
}
//#endregion
//#region src/host/spotlight/context.ts
/** Longest text one CallContext field carries (matches OMP `CONTEXT_FIELD_CHARS`). */
const CONTEXT_FIELD_CHARS = 2e3;
/** Up to this many earlier shell/program commands are carried in `state.commands`. */
const CONTEXT_COMMANDS = 3;
/**
* OMP completion-style probe when no explicit call intent is available.
* Whiskers measures attention from this tail onto each item.
*/
const SHAPE_PROBE = "The most important line in this output is: ";
/** OMP intent-grounded probe when `intent` is non-empty (`{intent}` sits in the measured tail). */
const SHAPE_INTENT_PROBE = "To get {intent}, the key line is: ";
/** Select the OMP probe matching whether `intent` is present. */
function shapeProbeFor(intent) {
	return intent.trim() !== "" ? SHAPE_INTENT_PROBE : SHAPE_PROBE;
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function cutStart(text) {
	return text.length > 2e3 ? text.slice(0, CONTEXT_FIELD_CHARS) : text;
}
function cutEnd(text) {
	return text.length > 2e3 ? text.slice(text.length - CONTEXT_FIELD_CHARS) : text;
}
/** Extract plain text blocks from a DSH `Message`. */
function messageTexts(message) {
	const out = [];
	for (const block of message.content) if (block.type === "text" && block.text !== "") out.push(block.text);
	return out;
}
function isHumanUserMessage(message) {
	if (message.role !== "user") return false;
	const sourceKind = message.source?.kind;
	return sourceKind === void 0 || sourceKind === "user" || sourceKind === "human";
}
/** Format `tool {args}` for Spotlight `source` (excluding description/intent fields). */
function callSummary(tool, args) {
	if (!isRecord(args)) return tool;
	const rest = {};
	let hasArgs = false;
	for (const key of Object.keys(args)) {
		if (key === "i" || key === "intent" || key === "description") continue;
		rest[key] = args[key];
		hasArgs = true;
	}
	if (!hasArgs) return tool;
	try {
		return `${tool} ${JSON.stringify(rest)}`;
	} catch {
		return tool;
	}
}
/** Extract the explicit intent/description field from tool arguments, if present. */
function callIntent(args) {
	if (!isRecord(args)) return "";
	for (const key of [
		"i",
		"intent",
		"description"
	]) {
		const val = args[key];
		if (typeof val === "string" && val.trim() !== "") return val.trim();
	}
	return "";
}
/** Build the Spotlight `source` string for one tool execution. */
function callSource(tool, args) {
	if (tool === "read" && isRecord(args) && typeof args.file_path === "string") {
		const offset = typeof args.offset === "number" ? args.offset : void 0;
		const limit = typeof args.limit === "number" ? args.limit : void 0;
		const range = offset !== void 0 && limit !== void 0 ? `:${String(offset)}-${String(offset + limit - 1)}` : offset !== void 0 ? `:${String(offset)}-` : "";
		return `read ${args.file_path}${range}`;
	}
	if ((tool === "bash" || tool === "pwsh") && isRecord(args) && typeof args.command === "string") return args.command;
	if (tool === "run_code" && isRecord(args) && typeof args.code === "string") return args.code;
	return callSummary(tool, args);
}
/** Read derived session messages safely from `exec.agent.session`. */
function readSessionMessages(exec) {
	const session = exec.agent?.session;
	if (typeof session?.deriveMessages !== "function") return [];
	try {
		return session.deriveMessages();
	} catch {
		return [];
	}
}
/** Read the session id safely from `exec.agent.session`. */
function readSessionId(exec) {
	const session = exec.agent?.session;
	return session?.header?.id ?? session?.id;
}
function toolCallCommandText(block) {
	let args;
	try {
		args = JSON.parse(block.arguments);
	} catch {
		return;
	}
	if (!isRecord(args)) return void 0;
	if ((block.name === "bash" || block.name === "pwsh") && typeof args.command === "string") return args.command;
	if (block.name === "run_code" && typeof args.code === "string") return args.code;
}
/**
* Build OMP-equivalent {@link CallContext} from DSH's derived message history
* and the current {@link ToolExecution}.
*/
function buildCallContext(exec, messages) {
	let task = "";
	let fallbackUserTask = "";
	for (const message of messages) {
		if (message.role !== "user") continue;
		const text = messageTexts(message).join("\n").trim();
		if (text === "") continue;
		if (fallbackUserTask === "") fallbackUserTask = text;
		if (isHumanUserMessage(message)) {
			task = text;
			break;
		}
	}
	if (task === "") task = fallbackUserTask;
	let callIndex = messages.length;
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message.role === "assistant" && message.content.some((block) => block.type === "tool-call" && block.id === exec.callId)) {
			callIndex = i;
			break;
		}
	}
	let said = "";
	const commands = [];
	for (let i = Math.min(callIndex, messages.length - 1); i >= 0; i--) {
		const message = messages[i];
		if (message.role !== "assistant") continue;
		const turnCommands = [];
		const turnText = [];
		const turnReasoning = [];
		for (const block of message.content) if (block.type === "tool-call") {
			if (block.id === exec.callId) break;
			const cmd = toolCallCommandText(block);
			if (cmd !== void 0) turnCommands.push(cmd);
		} else if (block.type === "text") turnText.push(block.text);
		else if (block.type === "reasoning") turnReasoning.push(block.text);
		if (i === callIndex || callIndex === messages.length && said === "") {
			const joinedText = turnText.join("").trim();
			const joinedReasoning = turnReasoning.join("\n").trim();
			if (joinedText !== "") said = joinedText;
			else if (joinedReasoning !== "") said = joinedReasoning;
		}
		for (let j = turnCommands.length - 1; j >= 0 && commands.length < CONTEXT_COMMANDS; j--) commands.push(cutStart(turnCommands[j]));
		if (commands.length >= CONTEXT_COMMANDS) break;
	}
	commands.reverse();
	const intent = callIntent(exec.arguments);
	const source = callSource(exec.name, exec.arguments);
	return {
		task: cutStart(task),
		said: cutEnd(said),
		intent: cutStart(intent),
		commands,
		source: cutStart(source)
	};
}
//#endregion
//#region src/host/spotlight/lines.ts
/**
* Line primitives, percentile heat ranking, and scorable-line alignment
* ported from OMP's `spotlight/shape/lines.ts`, `shape/run.ts`, and
* `tools/details/spotlight.ts`.
*
* @module
*/
/** A line emitted by earlier shaping (fold, gap, seen, cut note): never hidden or re-collapsed. */
const MARKER$1 = /^\s*(?:↺ :\d+-\d+\b|… \[|…\[|\[(?:display only|exit code|outline|cut|uniform)|\(\d+ rows\))/;
/** Generic intent stop-words that do not identify specific output lines. */
const STOP = new Set("find check read inspect whether where what which with from that this into have does show lines line file files code output the and for are see used uses use need needs most least recent latest first last many much each every about some other only when been will would could should there their them they than then also just like more less decide decides contain contains name names cover covers mention mentions touch touches happen happens cause causes make makes work works mean means added adding exact exactly introduced introduce count counts number".split(" "));
/**
* Lowercase words (`[a-z_][a-z0-9_]{3,}` excluding stop-words) plus compound
* tokens (`gen:rpc`, `index.ts`, `shard-3`) of length >= 4.
*/
function words(text) {
	const out = /* @__PURE__ */ new Set();
	const lower = text.toLowerCase();
	for (const w of lower.match(/[a-z_][a-z0-9_]{3,}/g) ?? []) if (!STOP.has(w)) out.add(w);
	for (const w of lower.match(/[a-z0-9_]+(?:[:./-][a-z0-9_]+)+/g) ?? []) if (w.length >= 4) out.add(w);
	return out;
}
/** Leading whitespace of the first non-blank line in `lines[from..to)`. */
function indentOfFirst(lines, from = 0, to = lines.length) {
	for (let i = from; i < to; i++) {
		const line = lines[i];
		if (line !== void 0 && line.trim() !== "") return /^\s*/.exec(line)?.[0] ?? "";
	}
	return "";
}
/**
* Filter blank lines before sending items to `/v1/spotlight`, then align the
* returned score array back onto the original lines (`null` for blank lines).
*/
function scorableLines(lines) {
	const items = lines.filter((line) => /\S/.test(line));
	return {
		items,
		align(scores) {
			if (items.length === lines.length) return [...scores];
			let i = 0;
			return lines.map((line) => /\S/.test(line) ? scores[i++] ?? 0 : null);
		}
	};
}
/**
* Percentile rank of each scored line in `[0, 1]` (0 coldest, 1 hottest; ties
* share their mean rank; lone scored line ranks 1; unscored lines are `null`).
*
* Spotlight outputs heavy-tailed attention mass (a couple of lines take most
* weight), so raw scores crush almost every line near 0; percentile ranks
* restore readable contrast for both selection and UI heatmaps.
*/
function heatRanks(scores) {
	const order = [];
	for (let line = 0; line < scores.length; line++) {
		const score = scores[line];
		if (score !== null && score !== void 0 && Number.isFinite(score)) order.push({
			score,
			line
		});
	}
	order.sort((a, b) => a.score - b.score);
	const ranks = Array.from({ length: scores.length }).fill(null);
	for (let i = 0; i < order.length;) {
		let j = i;
		while (j + 1 < order.length && order[j + 1].score === order[i].score) j++;
		const rank = order.length > 1 ? (i + j) / 2 / (order.length - 1) : 1;
		for (let k = i; k <= j; k++) ranks[order[k].line] = rank;
		i = j + 1;
	}
	return ranks;
}
/** Lightweight token count estimator (handles both ASCII code and CJK text). */
function estimateTokens(text) {
	if (text.length === 0) return 0;
	let nonAscii = 0;
	for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) nonAscii++;
	const ascii = text.length - nonAscii;
	return Math.ceil(ascii / 3.8 + nonAscii / 1.5);
}
//#endregion
//#region src/host/spotlight-client.ts
/**
* Stencil Spotlight (`/v1/spotlight`) HTTP client for NearToken.
*
* Aligns with OMP's `SpotlightClient`:
* - Uses completion-style probes (`The most important line in this output is: `
*   or `To get {intent}, the key line is: `) under question id `line`.
* - Sends `X-Session-ID` and `X-Stencil-Client`.
* - Compresses request bodies >= 16 KiB with `zstd` when supported by Node/Bun.
* - Filters blank lines before ranking and realigns scores back onto all lines.
*
* @module
*/
/** Default Spotlight model name when none is explicitly configured. */
const SPOTLIGHT_DEFAULT_MODEL = "Whiskers";
/** Relay path below the model-facing origin. */
const SPOTLIGHT_ROUTE = "/v1/spotlight";
/** How long a `402`/`403` probe denial is cached to avoid spamming the gateway. */
const PROBE_DENY_CACHE_MS = 216e5;
/** How long a successful probe is cached. */
const PROBE_OK_CACHE_MS = 3e5;
/** Default timeout for `GET /v1/spotlight`. */
const PROBE_TIMEOUT_MS = 5e3;
/** OMP question key sent in `POST /v1/spotlight`. */
const QUESTION_ID = "line";
/** Compress JSON request bodies at or above 16 KiB with zstd (matches OMP client). */
const ZSTD_MIN_BYTES = 16384;
/** Whether a catalog route serves Spotlight. */
function isSpotlightRoute(route) {
	if (route.model.toLowerCase() === "Whiskers".toLowerCase()) return true;
	return route.endpoints?.some((ep) => ep.toLowerCase() === "spotlight") ?? false;
}
/** Collect available Spotlight models and their groups from the unfiltered catalog. */
function spotlightCatalogModels(routes) {
	const byModel = /* @__PURE__ */ new Map();
	for (const route of routes) {
		if (!isSpotlightRoute(route)) continue;
		let entry = byModel.get(route.model);
		if (entry === void 0) {
			entry = {
				model: route.model,
				groups: [],
				thinkingLevels: /* @__PURE__ */ new Set()
			};
			byModel.set(route.model, entry);
		}
		if (!entry.groups.includes(route.group)) entry.groups.push(route.group);
		for (const level of route.reasoning ?? []) {
			const normalized = normalizeSpotlightThinking(level);
			if (normalized !== void 0) entry.thinkingLevels.add(normalized);
		}
	}
	return [...byModel.values()].map((entry) => ({
		model: entry.model,
		groups: entry.groups,
		thinkingLevels: entry.thinkingLevels.size > 0 ? SPOTLIGHT_THINKING_LEVELS.filter((level) => entry.thinkingLevels.has(level)) : SPOTLIGHT_THINKING_LEVELS
	}));
}
/**
* Resolve the route `(model, group, groupRef)` for one Spotlight call.
*/
function resolveSpotlightRoute(routes, requestedModel = "", requestedGroup = "") {
	const candidates = routes.filter(isSpotlightRoute);
	if (candidates.length === 0) return void 0;
	const wantedModel = requestedModel.trim();
	const modelMatches = wantedModel === "" ? candidates : candidates.filter((route) => route.model.toLowerCase() === wantedModel.toLowerCase());
	const pool = modelMatches.length > 0 ? modelMatches : wantedModel === "" ? candidates : [];
	if (pool.length === 0) return void 0;
	const wantedGroup = requestedGroup.trim();
	const chosen = wantedGroup === "" ? pool[0] : pool.find((route) => route.group === wantedGroup);
	if (chosen === void 0) return void 0;
	return chosen.groupRef === void 0 ? {
		model: chosen.model,
		group: chosen.group
	} : {
		model: chosen.model,
		group: chosen.group,
		groupRef: chosen.groupRef
	};
}
/** Clamp a raw finite score into `[0, 1]`. */
function clampSpotlightScore(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}
function combineSignals(caller, timeoutMs) {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort(/* @__PURE__ */ new Error(`spotlight timed out after ${String(timeoutMs)}ms`));
	}, Math.max(100, timeoutMs));
	const onAbort = () => {
		controller.abort(caller?.reason);
	};
	if (caller !== void 0) {
		if (caller.aborted) controller.abort(caller.reason);
		else caller.addEventListener("abort", onAbort, { once: true });
	}
	return {
		signal: controller.signal,
		cleanup: () => {
			clearTimeout(timer);
			caller?.removeEventListener("abort", onAbort);
		}
	};
}
function maybeCompressBody(jsonText) {
	if (Buffer.byteLength(jsonText, "utf8") < ZSTD_MIN_BYTES) return { body: jsonText };
	try {
		if (typeof zstdCompressSync === "function") return {
			body: zstdCompressSync(Buffer.from(jsonText, "utf8")),
			contentEncoding: "zstd"
		};
	} catch {}
	return { body: jsonText };
}
/** Reusable HTTP client for `/v1/spotlight`. */
var NearTokenSpotlightClient = class {
	deps;
	probeCache;
	constructor(deps) {
		this.deps = deps;
	}
	buildHeaders(apiKey, groupRef, sessionId) {
		return {
			...attributionHeaders(),
			...clientHeaders(),
			Authorization: `Bearer ${apiKey}`,
			"X-Stencil-Client": "dsh-neartoken",
			...groupRef === void 0 ? {} : { "x-neartoken-group": groupRef },
			...sessionId === void 0 || sessionId === "" ? {} : { "X-Session-ID": sessionId }
		};
	}
	/** Check whether the current account/route can access `/v1/spotlight`. */
	async probe(requestedModel = "", requestedGroup = "", force = false) {
		const apiKey = await this.deps.apiKey();
		if (apiKey === void 0 || apiKey === "") return {
			ok: false,
			status: 401,
			error: "unauthorized",
			message: "not signed in"
		};
		const resolved = resolveSpotlightRoute(await this.deps.routes(), requestedModel, requestedGroup);
		if (resolved === void 0) return {
			ok: false,
			status: 404,
			error: "model_not_found",
			message: "no spotlight route in catalog"
		};
		const cacheKey = `${this.deps.baseURL()}|${resolved.model}|${resolved.group}`;
		const now = Date.now();
		if (!force && this.probeCache !== void 0 && this.probeCache.key === cacheKey) {
			const ttl = this.probeCache.result.ok ? PROBE_OK_CACHE_MS : PROBE_DENY_CACHE_MS;
			if (now - this.probeCache.at < ttl) return {
				...this.probeCache.result,
				cached: true
			};
		}
		const carrier = this.deps.fetch ?? fetch;
		const { signal, cleanup } = combineSignals(void 0, PROBE_TIMEOUT_MS);
		try {
			const response = await carrier(`${this.deps.baseURL()}${SPOTLIGHT_ROUTE}`, {
				method: "GET",
				headers: this.buildHeaders(apiKey, resolved.groupRef),
				signal
			});
			if (response.status === 204 || response.ok) {
				const result = {
					ok: true,
					status: response.status
				};
				this.probeCache = {
					at: now,
					key: cacheKey,
					result
				};
				return result;
			}
			const body = await response.json().catch(() => ({}));
			const result = {
				ok: false,
				status: response.status,
				error: typeof body.error === "string" ? body.error : void 0,
				message: typeof body.message === "string" ? body.message : response.statusText
			};
			if (response.status === 402 || response.status === 403) this.probeCache = {
				at: now,
				key: cacheKey,
				result
			};
			return result;
		} catch (error) {
			return {
				ok: false,
				status: 0,
				error: "network_error",
				message: error instanceof Error ? error.message : String(error)
			};
		} finally {
			cleanup();
		}
	}
	/** Score non-blank `items` against the OMP probe via `POST /v1/spotlight`. */
	async score(req) {
		const apiKey = await this.deps.apiKey();
		if (apiKey === void 0 || apiKey === "") throw new Error("spotlight: not signed in");
		const resolved = resolveSpotlightRoute(await this.deps.routes(), req.model ?? "", req.group ?? "");
		if (resolved === void 0) throw new Error("spotlight: no matching route in catalog");
		const { items: nonBlankItems, align } = scorableLines(req.items);
		if (nonBlankItems.length === 0) return {
			model: resolved.model,
			group: resolved.group,
			scores: align([]),
			inputTokens: 0,
			latencyMs: 0
		};
		const cacheKey = `${this.deps.baseURL()}|${resolved.model}|${resolved.group}`;
		if (this.probeCache !== void 0 && this.probeCache.key === cacheKey && !this.probeCache.result.ok) {
			if (Date.now() - this.probeCache.at < PROBE_DENY_CACHE_MS && (this.probeCache.result.status === 402 || this.probeCache.result.status === 403)) throw new Error(`spotlight denied (${String(this.probeCache.result.status)}): ${this.probeCache.result.message ?? "unavailable"}`);
		}
		const probe = req.probeQuestion ?? shapeProbeFor(req.state.intent ?? "");
		const wireState = {
			task: req.state.task ?? "",
			commands: req.state.commands ?? [],
			said: req.state.said ?? "",
			intent: req.state.intent ?? ""
		};
		const { body, contentEncoding } = maybeCompressBody(JSON.stringify({
			model: resolved.model,
			state: wireState,
			source: req.source,
			items: nonBlankItems,
			questions: { [QUESTION_ID]: { probe } },
			thinking: normalizeSpotlightThinking(req.thinking) ?? "med"
		}));
		const carrier = this.deps.fetch ?? fetch;
		const timeoutMs = this.deps.timeoutMs();
		const { signal, cleanup } = combineSignals(req.signal, timeoutMs);
		const started = Date.now();
		try {
			const response = await carrier(`${this.deps.baseURL()}${SPOTLIGHT_ROUTE}`, {
				method: "POST",
				headers: {
					...this.buildHeaders(apiKey, resolved.groupRef, req.sessionId),
					"Content-Type": "application/json",
					...contentEncoding === void 0 ? {} : { "Content-Encoding": contentEncoding }
				},
				body,
				signal
			});
			if (!response.ok) {
				const errBody = await response.json().catch(() => ({}));
				const message = typeof errBody.message === "string" ? errBody.message : response.statusText;
				if (response.status === 402 || response.status === 403) this.probeCache = {
					at: Date.now(),
					key: cacheKey,
					result: {
						ok: false,
						status: response.status,
						error: typeof errBody.error === "string" ? errBody.error : void 0,
						message
					}
				};
				throw new Error(`spotlight HTTP ${String(response.status)}: ${message}`);
			}
			const payload = await response.json();
			const rawScores = payload.answers?.[QUESTION_ID]?.scores;
			if (!Array.isArray(rawScores) || rawScores.length !== nonBlankItems.length) throw new Error("spotlight: response scores length mismatch");
			const numeric = rawScores.map(clampSpotlightScore);
			const inputTokens = typeof payload.usage?.input_tokens === "number" && Number.isFinite(payload.usage.input_tokens) ? Math.max(0, Math.trunc(payload.usage.input_tokens)) : 0;
			const costUsd = response.headers.get("stencil-cost-usd") ?? void 0;
			const requestId = response.headers.get("x-request-id") ?? void 0;
			return {
				model: resolved.model,
				group: resolved.group,
				scores: align(numeric),
				inputTokens,
				costUsd,
				requestId,
				latencyMs: Date.now() - started
			};
		} finally {
			cleanup();
		}
	}
};
//#endregion
//#region src/host/spotlight/window.ts
/**
* OMP's budget-window selection, seen-run collapsing, passage peak protection,
* heading/table/commit preservation, uniform-output compression, and diff/grid
* detectors. Ported 1:1 from OMP `spotlight/shape/window.ts`.
*
* @module
*/
/** Approximate character cost of one gap marker. */
const FRAME_MARKER = 40;
/** A line of brackets/separators alone (`{`, `};`, `)`), after any line-number prefix. */
const BARE = /^\s*(?:\d+(?:#\w+)?[|:])?\s*[{}()[\];,]+\s*$/;
/** Rendered width at which a missed peak justifies checking the larger preview allowance. */
const MIN_PEAK_WIDTH = 160;
/** An island containing nothing but gap decoration folds into its surrounding omission. */
const DECORATION = /^(?:\.{3}|…|- •|---)?$/;
/** Markdown-style heading (`# dir/`, `## file.ts`, `### Section`). */
const HEADING = /^(#{1,6}) \S/;
/** Pipe table separator row (`| --- | ---: |`). */
const TABLE_RULE = /^\|(?:\s*:?---+:?\s*\|)+$/;
/** `git log` commit header, metadata lines, and `--stat` total. */
const COMMIT = /^commit [0-9a-f]{7,40}\b/;
const COMMIT_HEADER = /^(?:Merge|Author|AuthorDate|Commit|CommitDate|Date):/;
const STAT_TOTAL = /^ \d+ files? changed\b/;
/** No-score fallback order: lines nearer head or tail rank higher in `(0, 1]`. */
function headTail(n) {
	return Array.from({ length: n }, (_, i) => 1 - Math.min(i, n - 1 - i) / Math.max(1, n));
}
/** Ascending source-score order shared by peak selection and window density. */
function scoreOrder(scores) {
	return [...scores.keys()].sort((a, b) => (scores[a] ?? 0) - (scores[b] ?? 0));
}
/** Length-penalized percentile density (`rank / (len + 1)^0.25`) plus ascending score order. */
function rankLines(lines, scores) {
	const order = scoreOrder(scores);
	const density = Array.from({ length: lines.length });
	const denominator = Math.max(1, lines.length - 1);
	for (const [place, i] of order.entries()) {
		const text = lines[i] ?? "";
		density[i] = text.trim() !== "" ? place / denominator / (text.length + 1) ** .25 : -1;
	}
	return {
		density,
		order
	};
}
/** Context around line `i`, stepping past bare braces to the enclosing signature. */
function neighborhood(lines, i, reach = 1) {
	if (reach === 0) return [i, i];
	let lo = Math.max(0, i - reach);
	let hi = Math.min(lines.length - 1, i + reach);
	while (lo > 0 && BARE.test(lines[lo] ?? "")) lo--;
	while (hi + 1 < lines.length && BARE.test(lines[hi] ?? "")) hi++;
	return [lo, hi];
}
function footprint(width, why) {
	let chars = 0;
	for (let i = 0; i < why.length; i++) if (reasonShows(why[i])) chars += (width[i] ?? 0) + 1;
	else if (i === 0 || reasonShows(why[i - 1])) chars += FRAME_MARKER;
	return chars;
}
function marginal(width, why, unit, source) {
	const n = why.length;
	let cost = 0;
	let previous = -2;
	for (const j of unit) {
		if (why[j] !== "b" || source !== void 0 && !reasonShows(source[j])) continue;
		const left = j === 0 || previous === j - 1 || reasonShows(why[j - 1]);
		const right = j === n - 1 || reasonShows(why[j + 1]);
		cost += (width[j] ?? 0) + 1 + (left === right ? left ? -40 : FRAME_MARKER : 0);
		previous = j;
	}
	return cost;
}
/** Map each line to the column-names row of its Markdown pipe table, or `-1`. */
function tableOf(lines) {
	const table = Array.from({ length: lines.length }).fill(-1);
	let names = -1;
	for (let i = 0; i < lines.length; i++) {
		const row = (lines[i] ?? "").trim();
		if (!row.startsWith("|")) names = -1;
		else if (i > 0 && TABLE_RULE.test(row) && (lines[i - 1] ?? "").trimStart().startsWith("|")) names = i - 1;
		else if (names >= 0) {
			if (table[names + 1] !== names) {
				let title = names - 1;
				while (title >= 0 && (lines[title] ?? "").trim() === "") title--;
				table.fill(names, title >= 0 && HEADING.test(lines[title] ?? "") ? title : names, names + 2);
			}
			table[i] = names;
		}
	}
	return table;
}
function tableStructure(table, i) {
	const names = table[i] ?? -1;
	return names >= 0 && i <= names + 1;
}
function passage(table, lo, hi) {
	const unit = [];
	for (let j = lo; j <= hi; j++) {
		const names = table[j] ?? -1;
		if (names < 0 || j <= names + 1) continue;
		let top = names;
		while (top > 0 && table[top - 1] === names) top--;
		for (let s = top; s < lo && s <= names + 1; s++) unit.push(s);
		break;
	}
	for (let j = lo; j <= hi; j++) unit.push(j);
	return unit;
}
/**
* Budget-framed line selection: head & tail first, then best-first by `scores`
* with `±ctx` neighborhood, followed by peak-passage protection.
*/
function frameLines(width, lines, skip, scores, k) {
	const n = lines.length;
	const why = Array.from({ length: n }, (_, i) => skip[i] ? "r" : "b");
	const open = [...lines.keys()].filter((i) => !skip[i]);
	let used = 0;
	let last;
	const take = (i, reason) => {
		if (why[i] !== "b") return;
		why[i] = reason;
		used += (width[i] ?? 0) + 1;
	};
	const hidden = (unit) => {
		let chars = 0;
		for (const j of unit) if (why[j] === "b") chars += (width[j] ?? 0) + 1;
		return chars;
	};
	for (const i of [...open.slice(0, k.head), ...open.slice(-k.tail)]) for (const j of passage(k.table, i, i)) take(j, "s");
	const order = open.filter((i) => why[i] === "b" && (lines[i] ?? "").trim() !== "" && k.pick?.[i] !== false && !tableStructure(k.table, i)).sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a - b);
	for (const i of order) {
		if (why[i] !== "b") continue;
		let unit = passage(k.table, ...neighborhood(lines, i, k.ctx));
		let cost = FRAME_MARKER + hidden(unit);
		if (used + cost > k.budget) {
			unit = passage(k.table, i, i);
			cost = FRAME_MARKER + hidden(unit);
			if (used + cost > k.budget) continue;
		}
		for (const j of unit) take(j, j === i ? "a" : tableStructure(k.table, j) ? "s" : "c");
		used += FRAME_MARKER;
		last = {
			item: i,
			chars: cost
		};
		if (used >= k.budget) break;
	}
	fillSmallGaps(width, why);
	const compact = {
		why,
		used,
		last,
		budget: k.budget
	};
	let chosen = compact;
	if (k.passages !== void 0 && k.passages.peaks.length > 0) {
		const { named, previewChars } = k.passages;
		const peaks = k.passages.peaks.filter((i) => !tableStructure(k.table, i));
		if (previewChars !== void 0 && coverHotPassages(compact, lines, width, k.table, peaks, previewChars)) return compact;
		chosen = exchangePassages(compact, lines, width, k.table, scores, peaks, named);
	}
	if (k.source !== void 0 && k.source.length > 0) chosen = sourcePassages(chosen, lines, width, scores, k.source, k.passages?.peaks);
	if (chosen !== compact) {
		for (let i = 0; i < n; i++) if (skip[i] && chosen.why[i] === "b") chosen.why[i] = "r";
	}
	return chosen;
}
function sourcePassages(compact, lines, width, priority, peaks, viewPeaks) {
	const prior = compact.why;
	const n = prior.length;
	const bounds = (i) => [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
	const complete = (p) => {
		const [lo, hi] = bounds(p.line);
		for (let i = lo; i <= hi; i++) if (prior[i] === "b") return false;
		for (let i = p.head; i <= p.headEnd; i++) if (!reasonShows(prior[i])) return false;
		return true;
	};
	if (peaks.every(complete)) return compact;
	const owner = new Map(peaks.map((p) => [p.line, p]));
	const why = prior.map((r) => r === "r" ? "r" : "b");
	let last;
	let used = FRAME_MARKER;
	let limit = compact.budget;
	const pending = /* @__PURE__ */ new Map();
	const offer = (lo, hi, center, source) => {
		pending.clear();
		if (owner.has(center)) {
			const [before, after] = bounds(center);
			for (let j = before; j <= after; j++) if (why[j] === "b") pending.set(j, "c");
		}
		for (let i = lo; i <= hi; i++) {
			if (why[i] === "r" || source !== void 0 && !reasonShows(source[i])) continue;
			if (why[i] === "b") pending.set(i, source?.[i] ?? (i === center ? "a" : "c"));
		}
		for (const i of pending.keys()) {
			const p = owner.get(i);
			if (p !== void 0) {
				for (let j = p.head; j <= p.headEnd; j++) if (!reasonShows(why[j]) && !pending.has(j)) pending.set(j, "s");
			}
		}
		let cost = 0;
		for (const i of pending.keys()) {
			const left = i === 0 || reasonShows(why[i - 1]) || pending.has(i - 1);
			const right = i + 1 === n || reasonShows(why[i + 1]);
			cost += (width[i] ?? 0) + 1 + (left === right ? left ? -40 : FRAME_MARKER : 0);
		}
		if (used + cost > limit) return false;
		for (const [i, reason] of pending) why[i] = reason;
		if (pending.get(center) === "a") last = {
			item: center,
			chars: Math.max((width[center] ?? 0) + 1, cost)
		};
		used += cost;
		return true;
	};
	let visibleChars = 0;
	let gaps = 0;
	const retained = [];
	for (let i = 0; i < n; i++) {
		if (!reasonShows(prior[i])) {
			if (i === 0 || reasonShows(prior[i - 1])) gaps++;
			continue;
		}
		visibleChars += (width[i] ?? 0) + 1;
		retained.push(i);
		if (prior[i] === "s" || (priority[i] ?? 0) >= 20) offer(i, i, i, prior);
	}
	limit = Math.max(used, Math.min(limit, visibleChars + gaps * (FRAME_MARKER / 2)));
	for (const p of peaks) if (complete(p)) offer(...bounds(p.line), p.line, prior);
	const bids = [];
	const bid = (line, head, headEnd) => {
		const [lo, hi] = bounds(line);
		let price = 0;
		for (let j = head; j <= headEnd; j++) if (!reasonShows(why[j])) price += (width[j] ?? 0) + 1;
		for (let j = lo; j <= hi; j++) if ((j < head || j > headEnd) && why[j] === "b") price += (width[j] ?? 0) + 1;
		if (price > 0) bids.push({
			line,
			price: bids.length > 0 ? price : 0
		});
	};
	for (const p of peaks) bid(p.line, p.head, p.headEnd);
	for (const i of viewPeaks ?? []) if (!owner.has(i)) bid(i, i, i);
	for (const { line } of bids.sort((a, b) => a.price - b.price)) offer(...bounds(line), line);
	retained.sort((a, b) => Number(prior[b] === "a") - Number(prior[a] === "a") || (priority[b] ?? 0) - (priority[a] ?? 0));
	for (const i of retained) {
		if (why[i] !== "b") continue;
		if ((MARKER$1.test(lines[i] ?? "") || prior[i] === "c") && !(i > 0 && reasonShows(why[i - 1])) && !(i + 1 < n && reasonShows(why[i + 1]))) continue;
		if (!offer(...neighborhood(lines, i, prior[i] === "a" ? 1 : 0), i, prior)) offer(i, i, i, prior);
	}
	return {
		why,
		last,
		used,
		budget: compact.budget
	};
}
function exchangePassages(initial, lines, width, table, scores, peaks, named) {
	const prior = initial.why;
	const n = lines.length;
	const why = prior.map((reason) => reason === "r" ? "r" : "b");
	const restore = (unit) => {
		for (const j of unit) if (reasonShows(prior[j])) why[j] = prior[j];
	};
	const retained = [];
	for (let i = 0; i < n; i++) {
		if (!reasonShows(prior[i]) || tableStructure(table, i)) continue;
		retained.push(i);
		if (named(i)) restore(passage(table, ...neighborhood(lines, i, prior[i] === "a" ? 1 : 0)));
		else if (prior[i] === "s") restore(passage(table, i, i));
	}
	const bids = [];
	for (const line of peaks) {
		const unit = passage(table, ...neighborhood(lines, line));
		if (reasonShows(prior[line])) restore(unit);
		let missing = 0;
		for (const j of unit) if (prior[j] === "b") missing += (width[j] ?? 0) + 1;
		if (missing > 0) bids.push({
			line,
			unit,
			priority: bids.length > 0 ? missing : 0
		});
	}
	if (bids.length === 0) return initial;
	const limit = Math.min(footprint(width, prior), initial.budget);
	let used = footprint(width, why);
	if (used >= limit) return initial;
	let newChars = 0;
	let last = initial.last;
	for (const { line, unit } of bids.sort((a, b) => a.priority - b.priority)) {
		let fresh = 0;
		for (const j of unit) if (why[j] === "b" && prior[j] === "b") fresh += (width[j] ?? 0) + 1;
		if (fresh === 0 || newChars + fresh > limit / 2) continue;
		const cost = marginal(width, why, unit);
		if (used + cost > limit) continue;
		newChars += fresh;
		used += cost;
		if (why[line] === "b") last = {
			item: line,
			chars: Math.max((width[line] ?? 0) + 1, cost)
		};
		for (const j of unit) {
			if (why[j] !== "b") continue;
			why[j] = reasonShows(prior[j]) ? prior[j] : j === line ? "a" : tableStructure(table, j) ? "s" : "c";
		}
	}
	if (newChars === 0) return initial;
	retained.sort((a, b) => Number(prior[b] === "a") - Number(prior[a] === "a") || (scores[b] ?? 0) - (scores[a] ?? 0));
	for (const i of retained) {
		if (reasonShows(why[i])) continue;
		if (prior[i] === "c" && !(i > 0 && reasonShows(why[i - 1])) && !(i + 1 < n && reasonShows(why[i + 1]))) continue;
		let unit = passage(table, ...neighborhood(lines, i, prior[i] === "a" ? 1 : 0));
		let cost = marginal(width, why, unit, prior);
		if (used + cost > limit) {
			unit = passage(table, i, i);
			cost = marginal(width, why, unit, prior);
			if (used + cost > limit) continue;
		}
		restore(unit);
		used += cost;
	}
	return {
		why,
		used,
		budget: initial.budget,
		last: last !== void 0 && why[last.item] === "a" ? last : void 0
	};
}
function coverHotPassages(window, lines, width, table, peaks, previewChars) {
	if (!peaks.some((i) => window.why[i] === "b" && (width[i] ?? 0) >= MIN_PEAK_WIDTH)) return false;
	const ceiling = Math.min(2 * window.budget, Math.floor(previewChars / 6));
	let used = footprint(width, window.why);
	if (ceiling <= used) return false;
	const added = [];
	let last = window.last;
	for (const i of peaks) {
		const unit = passage(table, ...neighborhood(lines, i));
		if (!unit.some((j) => window.why[j] === "b")) continue;
		const cost = marginal(width, window.why, unit);
		if (used + cost > ceiling) {
			for (const j of added) window.why[j] = "b";
			return false;
		}
		if (window.why[i] === "b") last = {
			item: i,
			chars: Math.max((width[i] ?? 0) + 1, cost)
		};
		for (const j of unit) {
			if (window.why[j] !== "b") continue;
			added.push(j);
			window.why[j] = j === i ? "a" : tableStructure(table, j) ? "s" : "c";
		}
		used += cost;
	}
	window.used = used;
	window.last = last;
	window.budget = Math.max(window.budget, used);
	return true;
}
/** Fold shown islands consisting solely of divider decorations back into surrounding gaps. */
function foldDividers(window, lines) {
	for (let i = 0; i < lines.length;) {
		if (!reasonShows(window.why[i])) {
			i++;
			continue;
		}
		let j = i;
		let empty = true;
		while (j < lines.length && reasonShows(window.why[j])) {
			if (empty && (window.why[j] === "s" || !DECORATION.test((lines[j] ?? "").trim()))) empty = false;
			j++;
		}
		if (empty) {
			window.why.fill("b", i, j);
			if (window.last !== void 0 && window.last.item >= i && window.last.item < j) delete window.last;
		}
		i = j;
	}
}
/** Fill 1-line gaps or tiny 2-line gaps between shown lines (cheaper than emitting a gap marker). */
function fillSmallGaps(width, why) {
	const shows = (i) => {
		const reason = why[i];
		return reason === void 0 || reasonShows(reason);
	};
	const n = why.length;
	for (let i = 1; i < n - 1; i++) {
		if (shows(i) || !shows(i - 1)) continue;
		const seen = why[i] === "r";
		let j = i;
		while (j < n && j - i < 2 && !shows(j) && why[j] === "r" === seen) j++;
		if (j >= n || !shows(j)) continue;
		let chars = 0;
		for (let g = i; g < j; g++) chars += (width[g] ?? 0) + 1;
		if (j - i > 1 && chars > 80) continue;
		for (let g = i; g < j; g++) why[g] = "c";
	}
}
/** Keep enclosing Markdown / grep headings (`# dir/`, `## file.ts`) for every shown line. */
function keepHeadings(lines, why) {
	const shows = (i) => {
		const reason = why[i];
		return reason === void 0 || reasonShows(reason);
	};
	const open = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const heading = HEADING.exec(line);
		if (heading !== null) {
			const level = heading[1].length;
			while (open.length > 0 && open[open.length - 1].level >= level) open.pop();
		}
		if (shows(i) && line.trim() !== "") {
			for (const h of open) if (why[h.line] === "b") why[h.line] = "s";
		}
		if (heading !== null) open.push({
			line: i,
			level: heading[1].length
		});
	}
}
/** Keep `git log` commit headers + subject + `--stat` total for every shown commit line. */
function keepCommitHeaders(lines, why) {
	const shows = (i) => {
		const reason = why[i];
		return reason === void 0 || reasonShows(reason);
	};
	const open = (i) => {
		if (why[i] === "b" || why[i] === "r") why[i] = "s";
	};
	let header = -1;
	let pulled = -1;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (COMMIT.test(line)) {
			header = i;
			continue;
		}
		if (header < 0 || header === pulled || line.trim() === "" || !shows(i)) continue;
		let h = header;
		for (; h === header || COMMIT_HEADER.test(lines[h] ?? ""); h++) open(h);
		while (h < lines.length && (lines[h] ?? "").trim() === "") h++;
		if (h < lines.length && !COMMIT.test(lines[h] ?? "")) open(h);
		for (let end = h + 1; end < lines.length && !COMMIT.test(lines[end] ?? ""); end++) {
			if (!STAT_TOTAL.test(lines[end] ?? "")) continue;
			open(end);
			break;
		}
		pulled = header;
	}
}
//#endregion
//#region src/host/spotlight/engine.ts
/** OMP constants (matched to `oh-my-pi/packages/coding-agent/src/spotlight/shape/shape.ts`). */
const DEFAULT_BUDGET_CHARS = 3e3;
//#endregion
//#region src/host/spotlight-shaper.ts
/** Maximum number of Spotlight traces retained in memory. */
const MAX_TRACES = 200;
/** Display-only character cap per kept line in Level-1 summary rows (prevents giant DOM lines). */
const SUMMARY_LINE_MAX_CHARS = 360;
function capPreviewText(text, maxChars) {
	if (text.length <= maxChars) return text;
	const omitted = text.length - maxChars;
	return `${text.slice(0, maxChars)} … [+${String(omitted)}]`;
}
/** Collapse every contiguous run of inactive (`!kept`) lines into one slim divider and cap kept line previews. */
function buildTraceSummary(trace, seq) {
	const rows = [];
	const lines = trace.lines;
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (line.kept) {
			rows.push({
				kind: "line",
				line: line.text.length > SUMMARY_LINE_MAX_CHARS ? {
					...line,
					text: capPreviewText(line.text, SUMMARY_LINE_MAX_CHARS)
				} : line
			});
			i++;
			continue;
		}
		let j = i;
		while (j < lines.length && !lines[j].kept) j++;
		rows.push({
			kind: "fold",
			count: j - i,
			fromNo: lines[i].no,
			toNo: lines[j - 1].no
		});
		i = j;
	}
	const { lines: _omitted, ...meta } = trace;
	return {
		...meta,
		seq,
		rows
	};
}
/** In-memory ring buffer storing recent per-line Spotlight traces by `callId`. */
var SpotlightTraceStore = class {
	map = /* @__PURE__ */ new Map();
	sessionVersions = /* @__PURE__ */ new Map();
	_version = 0;
	_errorVersion = 0;
	_seq = 0;
	_seenCalls = 0;
	_lastTool;
	_lastSkipReason;
	_lastError;
	get version() {
		return this._version;
	}
	/** Version cursor scoped to one session (or global when `sessionId` is omitted). */
	versionFor(sessionId) {
		if (sessionId === void 0 || sessionId === "") return this._version;
		const sessionVer = this.sessionVersions.get(sessionId) ?? 0;
		if (sessionVer === 0 && this.map.size === 0) return this._version;
		return Math.max(sessionVer, this._errorVersion);
	}
	get diagnostics() {
		return {
			seenCalls: this._seenCalls,
			...this._lastTool === void 0 ? {} : { lastTool: this._lastTool },
			...this._lastSkipReason === void 0 ? {} : { lastSkipReason: this._lastSkipReason },
			...this._lastError === void 0 ? {} : { lastError: this._lastError }
		};
	}
	recordSeen(toolName, skipReason) {
		this._seenCalls++;
		this._lastTool = toolName;
		this._lastSkipReason = skipReason;
		if (skipReason === void 0) this._lastError = void 0;
		if (this.map.size === 0) this._version++;
	}
	recordError(toolName, message) {
		this._lastTool = toolName;
		this._lastSkipReason = void 0;
		this._lastError = message;
		this._version++;
		this._errorVersion = this._version;
	}
	set(trace) {
		if (this.map.has(trace.callId)) this.map.delete(trace.callId);
		this._seq++;
		const summary = buildTraceSummary(trace, this._seq);
		this.map.set(trace.callId, {
			trace,
			summary
		});
		while (this.map.size > MAX_TRACES) {
			const oldest = this.map.keys().next().value;
			if (oldest === void 0) break;
			this.map.delete(oldest);
		}
		this._lastTool = trace.toolName;
		this._lastSkipReason = void 0;
		this._lastError = void 0;
		this._version++;
		if (trace.sessionId !== void 0 && trace.sessionId !== "") this.sessionVersions.set(trace.sessionId, this._version);
	}
	get(callId) {
		return this.map.get(callId)?.trace;
	}
	/** Return full traces in chronological order (oldest first, newest at the bottom). */
	recent(limit = 50, sessionId) {
		const out = [];
		for (const entry of this.map.values()) {
			if (sessionId !== void 0 && sessionId !== "" && entry.trace.sessionId !== sessionId) continue;
			out.push(entry.trace);
		}
		return out.slice(-Math.max(1, limit));
	}
	/**
	* Return lightweight pre-folded Level-1 trace summaries in chronological order.
	* When `afterSeq` is valid (`0 < afterSeq <= currentSeq`), returns only newer
	* entries with `incremental: true` so existing cards keep referential identity.
	*/
	recentSummaries(limit = 100, sessionId, afterSeq) {
		const ver = this.versionFor(sessionId);
		const canIncremental = afterSeq !== void 0 && Number.isFinite(afterSeq) && afterSeq > 0 && afterSeq <= this._seq;
		const out = [];
		for (const entry of this.map.values()) {
			if (sessionId !== void 0 && sessionId !== "" && entry.summary.sessionId !== sessionId) continue;
			if (canIncremental && entry.summary.seq <= afterSeq) continue;
			out.push(entry.summary);
		}
		return {
			version: ver,
			incremental: canIncremental,
			traces: out.slice(-Math.max(1, limit)),
			diag: this.diagnostics
		};
	}
};
//#endregion
//#region src/host/spotlight-tool.ts
/** Maximum file or text size accepted by one `spotlight` call (matches OMP 4 MiB cap). */
const MAX_INPUT_BYTES = 4194304;
/** Maximum lines scanned in one call so huge generated files never OOM. */
const MAX_SCAN_LINES = 25e3;
/** Single-line width caps inside returned excerpts. Files preserve full prose/config lines; inline logs stay tighter. */
const FILE_MAX_LINE_CHARS = 2400;
const FILE_KEEP_LINE_CHARS = 2e3;
const TEXT_MAX_LINE_CHARS = 1200;
const TEXT_KEEP_LINE_CHARS = 1e3;
/** Upper cap on model-requested `budget` (operator settings above this still work as default). */
const MAX_TOOL_ARG_BUDGET_CHARS = 6e3;
/** Drop lines scoring below this fraction of the top Whiskers score so noise never pads the budget. */
const SIGNAL_FLOOR_RATIO = .15;
/** Only pull adjacent ±1 neighbor or 1-line gap context when the line is short (code/headers, not prose). */
const SHORT_CONTEXT_LINE_CHARS = 160;
/** Rare-word intent boost threshold (fallback only, when Whiskers is unavailable). */
const INTENT_LINES = 6;
/** Slack added to the tool deadline above the Spotlight HTTP timeout. */
const DEADLINE_MARGIN_MS$1 = 1e4;
/** Concise system-prompt guidance for Native mode (supports file_path or inline text). */
const SPOTLIGHT_TOOL_GUIDANCE = [
	"Use `spotlight` to extract relevant lines from large files (> ~250 lines or > 6k chars), spilled outputs (`Full formatted result stored at:`), or bulky logs before paging with `read`:",
	"- Combine multiple questions about the same file into ONE `spotlight` call with a single concrete `query` naming the exact symbols, keys, or behavior.",
	"- Kept file lines stay verbatim up to 2,000 chars: if the excerpt already answers the question, do not call `read` again. Use ranged `read(offset, limit)` only before editing or to expand a `… [A-B]` gap / `…[+N chars]` truncation.",
	"- Keep default `budget` (usually 3000; max 6000). Skip `spotlight` for small files or when you already know the line range."
].join("\n");
/** Concise system-prompt guidance for PTC (`run_code`) mode: pure semantic filter pipe over `text`. */
const SPOTLIGHT_PTC_GUIDANCE = [
	"Use `tools.spotlight({ text, query })` inside `run_code` as a semantic filter pipe before calling `inspect(...)` on large outputs (long files from `tools.read`, bulky `bash`/`grep` output, or logs > ~4k chars):",
	"- Pipe raw text into `tools.spotlight` and `inspect(hit.excerpt)` instead of dumping thousands of raw chars into context.",
	"- If a file exceeds `tools.read`'s 50 KB window, loop `tools.read` inside the same `run_code`, join lines as `${l.number}: ${l.text}`, and pass that string to `tools.spotlight({ text, query, source })`.",
	"- Combine multiple questions about the same text into ONE `query`; keep default `budget` (usually 3000; max 6000)."
].join("\n");
/** Compute rare-word intent line boost (matches OMP `intentLines`). */
function computeIntentLines(intent, lines, table) {
	const named = Array.from({ length: lines.length }).fill(false);
	const asked = words(intent);
	if (asked.size === 0) return named;
	const hits = /* @__PURE__ */ new Map();
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (MARKER$1.test(line) || tableStructure(table, i)) continue;
		for (const w of words(line)) {
			if (!asked.has(w)) continue;
			const at = hits.get(w);
			if (at !== void 0) at.push(i);
			else hits.set(w, [i]);
		}
	}
	for (const at of hits.values()) {
		if (at.length > INTENT_LINES) {
			named[at[0]] = true;
			named[at[at.length - 1]] = true;
			continue;
		}
		for (const i of at) named[i] = true;
	}
	return named;
}
/**
* Format the `spotlight` tool's model-facing envelope cleanly with real line
* numbers, query header, and follow-up hint.
*/
function formatSpotlightToolOutput(value) {
	const header = `<spotlight source="${value.source.replaceAll("\"", "&quot;")}" lines="${String(value.keptLines)}/${String(value.totalLines)}">`;
	const footer = value.keptLines < value.totalLines ? `\n(Showing ${String(value.keptLines)}/${String(value.totalLines)} lines; use read(offset, limit) only if a … [A-B] gap is needed.)` : `\n(All ${String(value.totalLines)} lines shown.)`;
	return `${header}\n${value.excerpt}${footer}\n</spotlight>`;
}
/** Format one kept line with its 1-based line number and width cap. */
function formatKeptLine(line, lineNo, maxChars, keepChars) {
	if (line.length > maxChars) return {
		text: `${String(lineNo)}: ${line.slice(0, keepChars)} …[+${(line.length - keepChars).toLocaleString("en-US")} chars]`,
		capped: true
	};
	return {
		text: `${String(lineNo)}: ${line}`,
		capped: false
	};
}
const PRE_NUMBERED_LINE = /^(\d+): ?(.*)$/;
/**
* Detect whether piped `text` already carries monotonic `N: ...` line prefixes
* (e.g. from `tools.read` lines joined as `${l.number}: ${l.text}` or `grep -n`).
* When >= 80% of non-blank lines match, strip the prefix before Whiskers scoring
* and preserve each line's original line number in the returned excerpt & trace.
*/
function parsePipedLines(rawLines, defaultFirstLine = 1) {
	let nonBlank = 0;
	let matched = 0;
	let prevNo = 0;
	const parsedNos = [];
	const parsedTexts = [];
	for (const line of rawLines) {
		if (line.trim() === "") {
			parsedNos.push(null);
			parsedTexts.push(line);
			continue;
		}
		nonBlank++;
		const m = PRE_NUMBERED_LINE.exec(line);
		const no = m !== null ? Number.parseInt(m[1], 10) : NaN;
		if (m !== null && Number.isFinite(no) && no >= 1 && no > prevNo) {
			matched++;
			prevNo = no;
			parsedNos.push(no);
			parsedTexts.push(m[2]);
		} else {
			parsedNos.push(null);
			parsedTexts.push(line);
		}
	}
	if (nonBlank >= 2 && matched / nonBlank >= .8) {
		const lineNumbers = [];
		let cursor = parsedNos.find((n) => n !== null) ?? defaultFirstLine;
		for (let i = 0; i < rawLines.length; i++) {
			const explicit = parsedNos[i];
			if (explicit !== null) {
				lineNumbers.push(explicit);
				cursor = explicit + 1;
			} else {
				lineNumbers.push(cursor);
				cursor++;
			}
		}
		return {
			lines: parsedTexts,
			lineNumbers,
			firstLine: lineNumbers[0] ?? defaultFirstLine,
			hadLineNumbers: true
		};
	}
	return {
		lines: [...rawLines],
		lineNumbers: rawLines.map((_, i) => defaultFirstLine + i),
		firstLine: defaultFirstLine,
		hadLineNumbers: false
	};
}
/**
* Render `finalWhy` into numbered excerpt lines and gap markers, returning both
* the formatted text and exact character length.
*/
function renderExcerpt(rawLines, finalWhy, lineNumbers, isFile, maxLineChars, keepLineChars) {
	const n = rawLines.length;
	const out = [];
	let keptLines = 0;
	let cappedLines = 0;
	for (let i = 0; i < n;) {
		if (reasonShows(finalWhy[i])) {
			const formatted = formatKeptLine(rawLines[i], lineNumbers[i] ?? i + 1, maxLineChars, keepLineChars);
			out.push(formatted.text);
			if (formatted.capped) cappedLines++;
			keptLines++;
			i++;
			continue;
		}
		let j = i + 1;
		while (j < n && !reasonShows(finalWhy[j])) j++;
		const fromNo = lineNumbers[i] ?? i + 1;
		const toNo = lineNumbers[j - 1] ?? j;
		const pad = isFile ? indentOfFirst(rawLines, i, j) : "";
		out.push(`${pad}… [${String(fromNo)}-${String(toNo)}]`);
		i = j;
	}
	return {
		excerpt: out.join("\n"),
		keptLines,
		cappedLines
	};
}
/**
* Enforce `effectiveBudget` strictly after structural passes (`keepHeadings`,
* `fillSmallGaps`, `keepCommitHeaders`) by shedding lowest-priority shown lines
* first (context -> structural -> scored), while always keeping the single
* highest-priority hit line.
*/
function trimToBudget(rawLines, finalWhy, priority, effectiveBudget, lineNumbers, isFile, maxLineChars, keepLineChars) {
	let rendered = renderExcerpt(rawLines, finalWhy, lineNumbers, isFile, maxLineChars, keepLineChars);
	if (rendered.excerpt.length <= effectiveBudget || rendered.keptLines <= 1) return rendered;
	let bestIdx = -1;
	let bestPri = -Infinity;
	const shown = [];
	for (let i = 0; i < finalWhy.length; i++) {
		if (!reasonShows(finalWhy[i])) continue;
		shown.push(i);
		const p = priority[i] ?? -Infinity;
		if (p > bestPri) {
			bestPri = p;
			bestIdx = i;
		}
	}
	const tierOf = (r) => r === "c" ? 0 : r === "s" ? 1 : 2;
	const dropOrder = shown.filter((i) => i !== bestIdx).sort((a, b) => tierOf(finalWhy[a]) - tierOf(finalWhy[b]) || (priority[a] ?? 0) - (priority[b] ?? 0) || b - a);
	for (const idx of dropOrder) {
		finalWhy[idx] = "b";
		rendered = renderExcerpt(rawLines, finalWhy, lineNumbers, isFile, maxLineChars, keepLineChars);
		if (rendered.excerpt.length <= effectiveBudget || rendered.keptLines <= 1) break;
	}
	return rendered;
}
/**
* Select high-signal lines from `rawLines` for `query` within `budgetChars`
* using Whiskers raw scores (with signal floor & short-line context) when
* available, strictly bounded to `budgetChars`.
*/
function selectSpotlightLines(rawLines, scores, query, budgetChars, firstLine, isFile, explicitLineNumbers) {
	const n = rawLines.length;
	const lineNumbers = explicitLineNumbers !== void 0 && explicitLineNumbers.length === n ? explicitLineNumbers : rawLines.map((_, i) => firstLine + i);
	const maxLineChars = isFile ? FILE_MAX_LINE_CHARS : TEXT_MAX_LINE_CHARS;
	const keepLineChars = isFile ? FILE_KEEP_LINE_CHARS : TEXT_KEEP_LINE_CHARS;
	const effectiveBudget = Math.max(400, Math.trunc(budgetChars));
	const fullFormatted = rawLines.map((line, i) => formatKeptLine(line, lineNumbers[i] ?? firstLine + i, maxLineChars, keepLineChars));
	const fullExcerpt = fullFormatted.map((f) => f.text).join("\n");
	if (fullExcerpt.length <= effectiveBudget || n <= 8) {
		const why = Array.from({ length: n }).fill("s");
		const steps = ["full"];
		if (fullFormatted.some((f) => f.capped)) steps.push("lines");
		return {
			excerpt: fullExcerpt,
			why,
			keptLines: n,
			usedChars: fullExcerpt.length,
			steps
		};
	}
	const table = tableOf(rawLines);
	const width = fullFormatted.map((f) => f.text.length);
	if (scores !== null) {
		const rawPriority = rawLines.map((line, i) => line.trim() !== "" ? scores[i] ?? 0 : -1);
		let maxScore = 0;
		for (const p of rawPriority) if (p > maxScore) maxScore = p;
		const signalFloor = maxScore * SIGNAL_FLOOR_RATIO;
		const finalWhy = Array.from({ length: n }).fill("b");
		const order = rawPriority.map((p, i) => ({
			i,
			p
		})).filter((entry) => entry.p >= 0).sort((a, b) => b.p - a.p || a.i - b.i);
		let used = 0;
		let pickedAny = false;
		for (const { i, p } of order) {
			if (pickedAny && p < signalFloor) break;
			const lineCost = (width[i] ?? 0) + 1;
			if (pickedAny && used + lineCost > effectiveBudget) continue;
			finalWhy[i] = "a";
			used += lineCost;
			pickedAny = true;
			for (const adj of [i - 1, i + 1]) {
				if (adj < 0 || adj >= n || finalWhy[adj] !== "b") continue;
				const adjLine = rawLines[adj] ?? "";
				if (adjLine.trim() === "" || adjLine.length > SHORT_CONTEXT_LINE_CHARS) continue;
				const adjCost = (width[adj] ?? 0) + 1;
				if (used + adjCost > effectiveBudget) continue;
				finalWhy[adj] = tableStructure(table, adj) ? "s" : "c";
				used += adjCost;
			}
		}
		for (let i = 1; i < n - 1; i++) {
			if (reasonShows(finalWhy[i])) continue;
			if (!reasonShows(finalWhy[i - 1]) || !reasonShows(finalWhy[i + 1])) continue;
			if ((rawLines[i] ?? "").length <= SHORT_CONTEXT_LINE_CHARS) finalWhy[i] = "c";
		}
		const whyOpt = [...finalWhy];
		keepHeadings(rawLines, whyOpt);
		if (!isFile) keepCommitHeaders(rawLines, whyOpt);
		const finalized = whyOpt.map((r) => r ?? "b");
		foldDividers({
			why: finalized,
			used,
			budget: effectiveBudget
		}, rawLines);
		const rendered = trimToBudget(rawLines, finalized, rawPriority, effectiveBudget, lineNumbers, isFile, maxLineChars, keepLineChars);
		const steps = ["window"];
		if (rendered.cappedLines > 0) steps.push("lines");
		return {
			excerpt: rendered.excerpt,
			why: finalized,
			keptLines: rendered.keptLines,
			usedChars: rendered.excerpt.length,
			steps
		};
	}
	const skip = Array.from({ length: n }).fill(false);
	const { density } = rankLines(rawLines, headTail(n));
	const asked = computeIntentLines(query, rawLines, table);
	const priority = density.map((d, i) => asked[i] ? 30 + d : d);
	const chosen = frameLines(width, rawLines, skip, priority, {
		budget: effectiveBudget,
		ctx: 1,
		head: 3,
		tail: 4,
		table
	});
	if (!chosen.why.some(reasonShows)) {
		let bestIdx = 0;
		let bestPri = -Infinity;
		for (let i = 0; i < n; i++) {
			if ((rawLines[i] ?? "").trim() === "") continue;
			const p = priority[i] ?? -Infinity;
			if (p > bestPri) {
				bestPri = p;
				bestIdx = i;
			}
		}
		chosen.why[bestIdx] = "a";
	}
	const why = [...chosen.why];
	keepHeadings(rawLines, why);
	if (!isFile) keepCommitHeaders(rawLines, why);
	fillSmallGaps(width, why);
	if (!isFile) keepCommitHeaders(rawLines, why);
	const finalWhy = why.map((r) => r ?? "b");
	const rendered = trimToBudget(rawLines, finalWhy, priority, effectiveBudget, lineNumbers, isFile, maxLineChars, keepLineChars);
	const steps = ["window"];
	if (rendered.cappedLines > 0) steps.push("lines");
	return {
		excerpt: rendered.excerpt,
		why: finalWhy,
		keptLines: rendered.keptLines,
		usedChars: rendered.excerpt.length,
		steps
	};
}
const SPOTLIGHT_OUTPUT_SPEC = {
	schema: {
		type: "object",
		additionalProperties: false,
		properties: {
			source: {
				type: "string",
				required: true
			},
			query: {
				type: "string",
				required: true
			},
			totalLines: {
				type: "integer",
				required: true
			},
			keptLines: {
				type: "integer",
				required: true
			},
			firstLine: {
				type: "integer",
				required: true
			},
			model: {
				type: "string",
				required: true
			},
			thinking: {
				type: "string",
				required: true
			},
			latencyMs: {
				type: "integer",
				required: true
			},
			savedTokens: {
				type: "integer",
				required: true
			},
			excerpt: {
				type: "string",
				required: true
			}
		}
	},
	render: (_args, value) => [{
		type: "text",
		text: formatSpotlightToolOutput(value)
	}],
	presentationMeta: (_args, value) => {
		const v = value;
		return {
			source: v.source,
			query: v.query,
			keptLines: v.keptLines,
			totalLines: v.totalLines,
			latencyMs: v.latencyMs
		};
	}
};
async function executeSpotlight(ctx, deps, args, exec, mode) {
	const query = args.query.trim();
	if (query === "") throw new ToolArgsError(["query must be a non-empty string"]);
	const hasFile = mode === "native" && typeof args.file_path === "string" && args.file_path.trim() !== "";
	const hasText = typeof args.text === "string" && args.text.length > 0;
	if (mode === "ptc") {
		if (!hasText) throw new ToolArgsError(["`text` must be a non-empty string"]);
	} else if (hasFile === hasText) throw new ToolArgsError(["provide exactly one of `file_path` or `text`"]);
	const settings = deps.settings();
	const configuredBudget = settings.budgetChars > 0 ? settings.budgetChars : DEFAULT_BUDGET_CHARS;
	const maxArgBudget = Math.max(MAX_TOOL_ARG_BUDGET_CHARS, configuredBudget);
	const budgetChars = args.budget !== void 0 && Number.isFinite(args.budget) ? Math.max(400, Math.min(maxArgBudget, Math.trunc(args.budget))) : configuredBudget;
	const thinking = normalizeSpotlightThinking(args.thinking) ?? settings.thinking;
	let sourceLabel;
	let rawText;
	let firstLine = 1;
	let isFile = false;
	if (hasFile) {
		const filePath = args.file_path.trim();
		const fs = ctx.get("fs");
		if (fs === void 0) throw new ToolContextUnavailableError(`cannot spotlight "${filePath}": no filesystem service is mounted`);
		const workingDirectory = ctx.get("workingDirectory");
		const cwd = workingDirectory === void 0 || exec.agent === void 0 ? void 0 : await workingDirectory.ensure(exec.agent, exec.signal);
		const target = await fs.resolve(filePath, {
			...cwd === void 0 ? {} : { cwd },
			signal: exec.signal
		});
		const info = await fs.stat(target, exec.signal);
		if (info === void 0) throw new ToolArgsError([`cannot spotlight "${target.displayPath}": file not found`]);
		if (info.type !== "file") throw new ToolArgsError([`cannot spotlight "${target.displayPath}": not a regular file`]);
		if (info.size !== void 0 && info.size > MAX_INPUT_BYTES) throw new ToolArgsError([`cannot spotlight "${target.displayPath}": file is ${(info.size / 1048576).toFixed(1)} MiB (limit 4 MiB); pass offset/limit or use grep`]);
		rawText = await fs.readText(target, exec.signal);
		ctx.emit("fs/observed", target, {
			kind: "present",
			version: info.version
		}, exec);
		sourceLabel = target.displayPath;
		isFile = true;
	} else {
		rawText = args.text;
		if (Buffer.byteLength(rawText, "utf8") > MAX_INPUT_BYTES) throw new ToolArgsError(["`text` exceeds the 4 MiB Spotlight input limit"]);
		const explicitSource = typeof args.source === "string" ? args.source.trim() : "";
		sourceLabel = explicitSource !== "" ? explicitSource : "inline text";
	}
	let allLines = rawText.replaceAll("\r\n", "\n").split("\n");
	if (allLines.length > 1 && allLines[allLines.length - 1] === "") allLines.pop();
	let lineNumbers;
	if (isFile) {
		const offset = args.offset !== void 0 && Number.isFinite(args.offset) ? Math.max(1, Math.trunc(args.offset)) : 1;
		if (offset > Math.max(1, allLines.length)) throw new ToolArgsError([`offset ${String(offset)} is past end of "${sourceLabel}" (${String(allLines.length)} lines)`]);
		const limit = args.limit !== void 0 && Number.isFinite(args.limit) ? Math.max(1, Math.min(MAX_SCAN_LINES, Math.trunc(args.limit))) : MAX_SCAN_LINES;
		firstLine = offset;
		allLines = allLines.slice(offset - 1, offset - 1 + limit);
		lineNumbers = allLines.map((_, i) => firstLine + i);
	} else {
		if (allLines.length > MAX_SCAN_LINES) allLines = allLines.slice(0, MAX_SCAN_LINES);
		const parsed = parsePipedLines(allLines, 1);
		allLines = parsed.lines;
		lineNumbers = parsed.lineNumbers;
		firstLine = parsed.firstLine;
		if (parsed.hadLineNumbers || /\.[a-zA-Z0-9]{1,8}$/.test(sourceLabel)) isFile = true;
	}
	const sessionId = readSessionId(exec);
	const callCtx = buildCallContext(exec, readSessionMessages(exec));
	const inText = allLines.join("\n");
	const inChars = inText.length;
	const inTokens = estimateTokens(inText);
	deps.traces.recordSeen("spotlight");
	let scores = null;
	let latencyMs = 0;
	let costUsd;
	let resolvedModel = settings.model;
	let resolvedGroup = settings.group;
	try {
		const scored = await deps.client.score({
			model: settings.model,
			group: settings.group,
			thinking,
			sessionId,
			state: {
				task: callCtx.task,
				commands: callCtx.commands,
				said: callCtx.said,
				intent: query
			},
			source: isFile ? `read ${sourceLabel}` : `spotlight ${sourceLabel}`,
			items: allLines,
			signal: exec.signal
		});
		scores = [...scored.scores];
		latencyMs = scored.latencyMs;
		costUsd = scored.costUsd;
		resolvedModel = scored.model;
		resolvedGroup = scored.group;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		deps.traces.recordError("spotlight", message);
		ctx.logger?.warn?.(`spotlight tool: ${message}; falling back to lexical + head/tail selection`);
	}
	const selected = selectSpotlightLines(allLines, scores, query, budgetChars, firstLine, isFile, lineNumbers);
	const outTokens = estimateTokens(selected.excerpt);
	const savedTokens = Math.max(0, inTokens - outTokens);
	const ranks = scores !== null ? heatRanks(scores) : Array.from({ length: allLines.length }).fill(null);
	const traceLines = allLines.map((lineText, idx) => {
		const reason = selected.why[idx] ?? "b";
		return {
			no: lineNumbers[idx] ?? firstLine + idx,
			score: scores?.[idx] ?? null,
			heat: ranks[idx] ?? null,
			kept: reasonShows(reason),
			why: reason,
			text: lineText
		};
	});
	deps.traces.set({
		callId: exec.callId,
		...sessionId === void 0 ? {} : { sessionId },
		createdAt: Date.now(),
		toolName: "spotlight",
		summary: sourceLabel !== "inline text" ? `${sourceLabel} — ${query}` : query,
		model: resolvedModel,
		group: resolvedGroup,
		thinking,
		steps: selected.steps,
		inChars,
		outChars: selected.excerpt.length,
		inTokens,
		outTokens,
		savedTokens,
		budgetChars,
		usedChars: selected.usedChars,
		latencyMs,
		...costUsd === void 0 ? {} : { costUsd },
		totalLines: traceLines.length,
		keptLines: selected.keptLines,
		lines: traceLines
	});
	return {
		source: sourceLabel,
		query,
		totalLines: traceLines.length,
		keptLines: selected.keptLines,
		firstLine,
		model: resolvedModel,
		thinking,
		latencyMs,
		savedTokens,
		excerpt: selected.excerpt
	};
}
function buildNativeSpotlightTool(ctx, deps) {
	return defineTool({
		name: "spotlight",
		guidance: {
			section: "tool:spotlight",
			order: "TOOL_READ",
			text: SPOTLIGHT_TOOL_GUIDANCE,
			retirement: "The spotlight tool is no longer available. Use read or grep directly."
		},
		description: "Extract the most relevant lines from a large file, spilled output, or long text for a `query` via Spotlight (Whiskers). Returns line-numbered (`N: ...`) excerpts with `… [A-B]` gaps. Pass `file_path` OR `text` plus `query`.",
		parameters: {
			query: {
				type: "string",
				required: true,
				description: "Concrete extraction question naming the symbols, errors, keys, or behavior needed."
			},
			file_path: {
				type: "string",
				description: "File or spilled-output path to scan. Mutually exclusive with `text`."
			},
			offset: {
				type: "integer",
				description: "1-based starting line for `file_path` (default 1)."
			},
			limit: {
				type: "integer",
				description: "Max lines to scan from `file_path` (default up to 25,000)."
			},
			text: {
				type: "string",
				description: "Inline text (e.g. command output) to filter. Mutually exclusive with `file_path`."
			},
			budget: {
				type: "integer",
				description: "Hard char budget for excerpt (400–6000; omit for configured default, usually 3000)."
			},
			thinking: {
				type: "string",
				enum: [...SPOTLIGHT_THINKING_LEVELS],
				description: "Optional effort override (low / med / high / max)."
			}
		},
		output: SPOTLIGHT_OUTPUT_SPEC,
		timeoutMs: Math.max(5e3, deps.settings().timeoutMs) + DEADLINE_MARGIN_MS$1,
		isConcurrencySafe: () => true,
		execute: (args, exec) => executeSpotlight(ctx, deps, args, exec, "native"),
		presentCall(args) {
			const target = typeof args.file_path === "string" && args.file_path.trim() !== "" ? args.file_path.trim() : "text";
			const query = args.query.trim();
			return {
				card: "generic",
				title: query === "" ? `Spotlight ${target}` : `Spotlight ${target} · ${query.slice(0, 80)}`,
				kind: "read",
				...typeof args.file_path === "string" && args.file_path.trim() !== "" ? { locations: [{ path: args.file_path.trim() }] } : {}
			};
		}
	});
}
function buildPtcSpotlightTool(ctx, deps) {
	return defineTool({
		name: "spotlight",
		guidance: {
			section: "tool:spotlight",
			order: "TOOL_READ",
			text: SPOTLIGHT_PTC_GUIDANCE,
			retirement: "The spotlight tool is no longer available. Filter output directly in run_code."
		},
		description: "Semantic filter pipe for `run_code`: score lines of `text` against `query` via Spotlight (Whiskers) and return a compact line-numbered excerpt (`N: ...` with `… [A-B]` gaps). Preserves existing `N: ...` line numbers when piped from `tools.read`.",
		parameters: {
			text: {
				type: "string",
				required: true,
				description: "Raw text to filter (e.g. command stdout, search output, or joined lines from `tools.read`)."
			},
			query: {
				type: "string",
				required: true,
				description: "Concrete extraction question naming the symbols, errors, keys, or behavior needed."
			},
			source: {
				type: "string",
				description: "Optional short label (e.g. file path or command name) for display in the Spotlight sidebar."
			},
			budget: {
				type: "integer",
				description: "Hard char budget for excerpt (400–6000; omit for configured default, usually 3000)."
			},
			thinking: {
				type: "string",
				enum: [...SPOTLIGHT_THINKING_LEVELS],
				description: "Optional effort override (low / med / high / max)."
			}
		},
		output: SPOTLIGHT_OUTPUT_SPEC,
		timeoutMs: Math.max(5e3, deps.settings().timeoutMs) + DEADLINE_MARGIN_MS$1,
		isConcurrencySafe: () => true,
		execute: (args, exec) => executeSpotlight(ctx, deps, args, exec, "ptc"),
		presentCall(args) {
			const target = typeof args.source === "string" && args.source.trim() !== "" ? args.source.trim() : "text";
			const query = args.query.trim();
			return {
				card: "generic",
				title: query === "" ? `Spotlight ${target}` : `Spotlight ${target} · ${query.slice(0, 80)}`,
				kind: "read"
			};
		}
	});
}
/** Check whether a scope (or unscoped root) runs under a PTC (`run_code`) tool registry. */
function isPtcScope(ctx, scope) {
	try {
		return ctx.tools?.get?.(RUN_CODE_NAME, scope) !== void 0;
	} catch {
		return false;
	}
}
/**
* Register the model-facing `spotlight` tool with automatic Native vs PTC adaptation:
* - Native scopes get `spotlight(file_path | text, query, ...)`
* - PTC (`run_code`) scopes automatically shadow it with pure-pipe `spotlight(text, query, ...)`
*
* @param ctx - plugin context carrying `tools`.
* @param deps - live Spotlight settings, HTTP client, and trace store.
* @returns disposer that unmounts global + per-agent registrations and listeners.
*/
function registerSpotlightTool(ctx, deps) {
	const nativeTool = buildNativeSpotlightTool(ctx, deps);
	const ptcTool = buildPtcSpotlightTool(ctx, deps);
	let globalMode = isPtcScope(ctx) ? "ptc" : "native";
	let disposeGlobal = ctx.tools.register(globalMode === "ptc" ? ptcTool : nativeTool);
	const agentOverrides = /* @__PURE__ */ new Map();
	let syncing = false;
	let disposed = false;
	const dropAgent = (agent) => {
		const existing = agentOverrides.get(agent);
		if (existing === void 0) return;
		agentOverrides.delete(agent);
		try {
			existing.dispose();
		} catch {}
	};
	const syncAgent = (agent) => {
		if (disposed) return;
		const agentMode = isPtcScope(ctx, agent) ? "ptc" : "native";
		const existing = agentOverrides.get(agent);
		if (agentMode === globalMode) {
			if (existing !== void 0) dropAgent(agent);
			return;
		}
		if (existing?.mode === agentMode) return;
		if (existing !== void 0) dropAgent(agent);
		const registerOnAgent = agent.ctx?.tools?.register;
		if (typeof registerOnAgent !== "function") return;
		const dispose = registerOnAgent.call(agent.ctx.tools, agentMode === "ptc" ? ptcTool : nativeTool);
		agentOverrides.set(agent, {
			mode: agentMode,
			dispose
		});
	};
	const syncAll = () => {
		if (disposed || syncing) return;
		syncing = true;
		try {
			const nextGlobal = isPtcScope(ctx) ? "ptc" : "native";
			if (nextGlobal !== globalMode) {
				globalMode = nextGlobal;
				disposeGlobal?.();
				disposeGlobal = ctx.tools.register(globalMode === "ptc" ? ptcTool : nativeTool);
			}
			const live = (ctx.get?.("agents"))?.list?.() ?? [];
			const liveSet = new Set(live);
			for (const tracked of [...agentOverrides.keys()]) if (!liveSet.has(tracked)) dropAgent(tracked);
			for (const agent of live) syncAgent(agent);
		} finally {
			syncing = false;
		}
	};
	const ctxEvents = ctx;
	const offCreated = ctxEvents.on?.("agent/created", (payload) => {
		const agent = payload?.agent;
		if (agent === void 0 || syncing) return;
		syncing = true;
		try {
			syncAgent(agent);
		} finally {
			syncing = false;
		}
	}, { global: true });
	const offDisposed = ctxEvents.on?.("agent/disposed", (payload) => {
		const agent = payload?.agent;
		if (agent !== void 0) dropAgent(agent);
	}, { global: true });
	const offToolsChange = ctxEvents.on?.("tools/change", () => {
		syncAll();
	});
	syncAll();
	return () => {
		disposed = true;
		offCreated?.();
		offDisposed?.();
		offToolsChange?.();
		for (const agent of [...agentOverrides.keys()]) dropAgent(agent);
		disposeGlobal?.();
		disposeGlobal = void 0;
	};
}
/** Brotli quality to encode at: past this a smaller body costs real CPU. */
const QUALITY = 5;
/** The header pair that announces a brotli body. */
const BROTLI_HEADERS = { "content-encoding": "br" };
const compress = promisify(brotliCompress);
/** One body in the clear: the shape every bail-out below returns. */
const CLEAR = {
	headers: {},
	compressed: false
};
/**
* POST one JSON body, compressed when that pays for itself.
*
* The one place a call leaves this plugin, so the threshold, the encoding, and
* the fallback below cannot drift between the chat wires and the picture
* channel.
* @param send - the HTTP carrier, so a test or a caller can substitute one.
* @param url - absolute endpoint.
* @param request - headers, body, and cancellation.
* @returns the response, compressed or not; never a response the caller has to discard.
*/
async function postJson(send, url, request) {
	const encoded = await encodeBody(request.json);
	const post = (payload, encoding) => send(url, {
		method: "POST",
		headers: {
			...request.headers,
			...encoding
		},
		body: payload,
		signal: request.signal
	});
	const response = await post(encoded.body, encoded.headers);
	if (response.status !== 400 || !encoded.compressed) return response;
	await response.body?.cancel().catch(() => {});
	return post(request.json, {});
}
/**
* Compress one request body, when that pays for itself.
*
* Compression is an optimization on top of a request that must go out either
* way, so every failure here — a runtime without brotli, a body that does not
* shrink, an encoder error — sends the body in the clear rather than failing
* the call.
* @param json - the serialized request body.
* @returns the bytes to send, the headers they need, and whether they are packed.
*/
async function encodeBody(json) {
	const bytes = Buffer.byteLength(json, "utf8");
	if (bytes < 16384) return {
		body: json,
		...CLEAR
	};
	try {
		const packed = await compress(Buffer.from(json, "utf8"), { params: { [constants.BROTLI_PARAM_QUALITY]: QUALITY } });
		if (packed.byteLength >= bytes) return {
			body: json,
			...CLEAR
		};
		return {
			body: new Uint8Array(packed),
			headers: BROTLI_HEADERS,
			compressed: true
		};
	} catch {
		return {
			body: json,
			...CLEAR
		};
	}
}
//#endregion
//#region src/host/images.ts
/** Model names that generate pictures on this kind of site, in or out of the catalog's endpoint list. */
const IMAGE_NAME = /image|imagine|nano-banana|imagen|flux|seedream|dall-?e|midjourney|recraft|ideogram/i;
/**
* Media models that are not picture generators. A catalog shares one namespace,
* so a speech or video route whose name mentions images still must not appear as
* a picture model.
*/
const NON_IMAGE_NAME = /tts|transcri|\basr\b|speech|embed|rerank|veo|video|lyria|music|sora|whisper/i;
/** The site's durable-task surface for picture models. */
const TASKS_PATH = "/v1/images/tasks";
/** The synchronous picture surface: a site without tasks, and a site that answers one here anyway. */
const GENERATIONS_PATH = "/v1/images/generations";
/** The site's edit surface: a picture to start from and what to change about it. */
const EDITS_PATH = "/v1/images/edits";
/**
* Statuses that mean this site has no usable edit route for the request as it
* was shaped: the route does not exist (404/405) or the site will only take a
* multipart edit body (415). The reference pictures then ride the generation
* submit instead, as they did before the route existed.
*
* A 400 is deliberately absent: that is a rejected request, not a missing
* route, and replaying it on another endpoint would bill a second generation.
*/
const EDIT_UNSUPPORTED_STATUS = /* @__PURE__ */ new Set([
	404,
	405,
	415
]);
/** First poll interval, and the ceiling it backs off to (HANDOFF-new-api.md part 7). */
const POLL_FIRST_MS = 3e3;
const POLL_MAX_MS = 5e3;
/** How much each poll adds before it reaches {@link POLL_MAX_MS}. */
const POLL_STEP_MS = 1e3;
/**
* Statuses worth re-reading the same task for: a gateway's own failure says
* nothing about the task, which is still running behind it.
*/
const TRANSIENT_STATUS = /* @__PURE__ */ new Set([
	408,
	425,
	429,
	500,
	502,
	503,
	504
]);
/**
* Whether a catalog route is a picture generator.
* @param model - the bare model name.
* @param endpoints - the surfaces the site declares for it, when it declares any.
* @returns true when the model generates pictures.
*/
function isImageModel(model, endpoints) {
	if (NON_IMAGE_NAME.test(model)) return false;
	if (endpoints?.includes("image-generation") === true) return true;
	return IMAGE_NAME.test(model);
}
/**
* Which request shape one image model speaks.
*
* The Gemini family declares `gemini` and a compatible `openai` surface; the
* native one answers the picture as a structured `inlineData` part, where the
* compatible one wraps it in assistant text as a data URL. Native measured 74 s
* against chat's 110 s for the same model and prompt, and it does not depend on
* a gateway conversion, so it is the route when the site declares it.
* @param endpoints - the surfaces the site declares for the model.
* @returns `images` for an `image-generation` model, `genai` for a Gemini one, `chat` otherwise.
*/
function imageChannel(endpoints) {
	if (endpoints?.includes("image-generation") === true) return "images";
	if (endpoints?.includes("gemini") === true) return "genai";
	return "chat";
}
/** The request members only the images endpoint understands. */
const IMAGES_ONLY_PARAMETERS = [
	"size",
	"quality",
	"background"
];
/**
* Refuse a parameter the model's channel cannot carry.
*
* A chat-completions picture model accepts none of these: the site would either
* reject the body or silently drop the member, and a silently dropped size looks
* exactly like the model ignoring the instruction. One clear refusal teaches the
* caller more than a request that half-works.
* @param channel - the request shape the model speaks.
* @param request - the requested members.
*/
function assertChannelParameters(channel, request) {
	if (channel === "images") return;
	const unsupported = IMAGES_ONLY_PARAMETERS.filter((name) => request[name] !== void 0);
	if (unsupported.length === 0) return;
	throw new Error(`${unsupported.join(", ")} can only be sent to an image-generation model; ${request.model} answers ${channel === "genai" ? "Gemini generateContent" : "chat completions"}, so drop ${unsupported.length === 1 ? "it" : "them"} or enable a model such as gpt-image-2.5-flare for these settings`);
}
/** An inline picture inside a chat answer. */
const DATA_URL = /data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)/i;
/** A picture link inside a chat answer: markdown first, then a bare URL the extensions identify. */
const IMAGE_LINK = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)"']+?\.(?:png|jpe?g|webp|gif))/i;
/**
* Read a gateway's answer as one picture, whatever shape that gateway used.
* @param body - the parsed JSON answer.
* @returns the picture reference, or undefined when the answer carries none.
*/
function extractImageReply(body) {
	if (typeof body !== "object" || body === null) return void 0;
	const root = body;
	for (const entry of Array.isArray(root.data) ? root.data : []) {
		if (typeof entry !== "object" || entry === null) continue;
		const row = entry;
		if (typeof row.b64_json === "string" && row.b64_json.length > 0) return {
			kind: "base64",
			data: row.b64_json
		};
		if (typeof row.url === "string" && row.url.length > 0) return {
			kind: "url",
			url: row.url
		};
	}
	for (const choice of Array.isArray(root.choices) ? root.choices : []) {
		if (typeof choice !== "object" || choice === null) continue;
		const message = choice.message;
		if (typeof message !== "object" || message === null) continue;
		const reply = replyFromMessage(message);
		if (reply !== void 0) return reply;
	}
	for (const candidate of Array.isArray(root.candidates) ? root.candidates : []) {
		if (typeof candidate !== "object" || candidate === null) continue;
		const content = candidate.content;
		if (typeof content !== "object" || content === null) continue;
		const parts = content.parts;
		if (!Array.isArray(parts)) continue;
		for (const part of parts) {
			if (typeof part !== "object" || part === null) continue;
			const inline = part.inlineData ?? part.inline_data;
			if (typeof inline !== "object" || inline === null) continue;
			const data = inline.data;
			if (typeof data === "string" && data.length > 0) return {
				kind: "base64",
				data
			};
		}
	}
}
/**
* Read one chat message as a picture: its text may embed a data URL or link it.
* @param message - the chat message object.
* @returns the picture reference, or undefined when the message carries none.
*/
function replyFromMessage(message) {
	const text = messageText(message.content);
	const inline = DATA_URL.exec(text);
	if (inline?.[2] !== void 0) return {
		kind: "base64",
		data: inline[2]
	};
	const link = IMAGE_LINK.exec(text);
	const url = link?.[1] ?? link?.[2];
	if (url !== void 0) return {
		kind: "url",
		url
	};
	return replyFromImages(message.images);
}
/**
* Flatten a chat message's content into the text its picture would be in.
* @param content - the message's `content` member, a string or a part list.
* @returns the concatenated text.
*/
function messageText(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts = [];
	for (const part of content) {
		if (typeof part !== "object" || part === null) continue;
		const text = part.text;
		if (typeof text === "string") parts.push(text);
	}
	return parts.join("\n");
}
/**
* Read the alternate chat convention, where pictures ride an `images` member.
* @param images - the message's `images` member.
* @returns the first picture reference, or undefined.
*/
function replyFromImages(images) {
	if (!Array.isArray(images)) return void 0;
	for (const image of images) {
		if (typeof image === "string") {
			if (image.startsWith("data:image/")) {
				const inline = DATA_URL.exec(image);
				if (inline?.[2] !== void 0) return {
					kind: "base64",
					data: inline[2]
				};
			}
			if (image.startsWith("http")) return {
				kind: "url",
				url: image
			};
			continue;
		}
		if (typeof image !== "object" || image === null) continue;
		const row = image;
		const nested = row.image_url;
		const candidate = typeof row.url === "string" ? row.url : typeof nested === "object" && nested !== null && typeof nested.url === "string" ? nested.url : void 0;
		if (candidate !== void 0) return {
			kind: "url",
			url: candidate
		};
	}
}
const PNG_SIGNATURE = [
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
];
const JPEG_SIGNATURE = [
	255,
	216,
	255
];
/**
* Read an image's media type from its own bytes.
* @param data - the encoded picture.
* @returns the media type, or undefined when the bytes are not a supported image.
*/
function sniffImageMediaType(data) {
	const starts = (offset, expected) => expected.every((byte, index) => data[offset + index] === byte);
	const ascii = (offset, value) => {
		for (let index = 0; index < value.length; index += 1) if (data[offset + index] !== value.charCodeAt(index)) return false;
		return true;
	};
	if (data.byteLength >= PNG_SIGNATURE.length && starts(0, PNG_SIGNATURE)) return "image/png";
	if (data.byteLength >= JPEG_SIGNATURE.length && starts(0, JPEG_SIGNATURE)) return "image/jpeg";
	if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
	if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
}
/**
* Ask the site for one picture and return its bytes.
*
* The group matters as much as the model: the same model can be offered by
* several groups at different prices, and the site routes by the group
* reference header, so the caller names both.
*/
var NearTokenImageClient = class {
	deps;
	/**
	* @param deps - the site root, the key, the catalog, and the time budget.
	*/
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Generate one picture.
	* @param request - model, group, prompt, optional size, and the caller's cancellation.
	* @returns the encoded picture.
	* @throws {Error} when the site refuses the request or answers without a picture.
	*/
	async generate(request) {
		const route = (await this.deps.routes()).find((entry) => entry.model === request.model && entry.group === request.group);
		const channel = imageChannel(route?.endpoints);
		assertChannelParameters(channel, request);
		const timeoutMs = this.deps.timeoutMs();
		const budget = AbortSignal.timeout(timeoutMs);
		const signal = request.signal === void 0 ? budget : AbortSignal.any([request.signal, budget]);
		const key = await this.deps.apiKey();
		const send = this.deps.fetch ?? fetch;
		return await this.attempt({
			...request,
			channel,
			route,
			key,
			signal,
			send,
			timeoutMs
		}).catch((error) => {
			if (!budget.aborted) throw error;
			throw new Error(`the site did not return an image within ${String(Math.round(timeoutMs / 1e3))}s (imageTimeoutMs); ${request.model} can be this slow — a submitted task keeps running on the site and is billed when it finishes, so raise imageTimeoutMs or enable a faster image model`, { cause: error });
		});
	}
	/**
	* One generation under the time budget: the channel decides whether the
	* picture comes back in the answer or has to be waited for, and both shapes
	* end as one picture reference.
	* @param request - the call, already resolved to a channel and group.
	* @returns the encoded picture.
	*/
	async attempt(request) {
		const pictures = request.images ?? [];
		const reply = request.channel === "images" ? pictures.length === 0 ? await this.imagesReply(request, pictures) : await this.editReply(request, pictures) : await this.chatReply(request, pictures);
		if (reply === void 0) throw new Error(`${request.model} answered without an image; the model may not generate pictures on this site`);
		const bytes = reply.kind === "base64" ? Uint8Array.from(Buffer.from(reply.data, "base64")) : await this.download(reply.url, request.signal, request.send);
		const mediaType = sniffImageMediaType(bytes);
		if (mediaType === void 0) throw new Error(`${request.model} returned ${String(bytes.byteLength)} bytes that are not a PNG/JPEG/WebP/GIF image`);
		return {
			model: request.model,
			group: request.group,
			mediaType,
			bytes
		};
	}
	/** The headers every picture call carries; only the credential header is the channel's own. */
	requestHeaders(request) {
		return {
			...attributionHeaders(),
			...clientHeaders(),
			"content-type": "application/json",
			...request.channel === "genai" ? { "x-goog-api-key": request.key } : { authorization: `Bearer ${request.key}` },
			...request.route?.groupRef === void 0 ? {} : { "x-neartoken-group": request.route.groupRef }
		};
	}
	/** The headers a poll carries: the same credential, no routing decision left to make. */
	pollHeaders(request) {
		return {
			...attributionHeaders(),
			...clientHeaders(),
			authorization: `Bearer ${request.key}`
		};
	}
	/**
	* The serialized body one channel sends.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded.
	* @returns the JSON body.
	*/
	requestBody(request, pictures) {
		return JSON.stringify(request.channel === "images" ? {
			model: request.model,
			prompt: request.prompt,
			n: 1,
			...request.size === void 0 ? {} : { size: request.size },
			...request.quality === void 0 ? {} : { quality: request.quality },
			...request.background === void 0 ? {} : { background: request.background },
			...pictures.length === 0 ? {} : { image: pictures.map((picture) => `data:${picture.mediaType};base64,${picture.data}`) }
		} : request.channel === "genai" ? { contents: [{
			role: "user",
			parts: [{ text: request.prompt }, ...pictures.map((picture) => ({ inlineData: {
				mimeType: picture.mediaType,
				data: picture.data
			} }))]
		}] } : {
			model: request.model,
			messages: [{
				role: "user",
				content: pictures.length === 0 ? request.prompt : [{
					type: "text",
					text: request.prompt
				}, ...pictures.map((picture) => ({
					type: "image_url",
					image_url: { url: `data:${picture.mediaType};base64,${picture.data}` }
				}))]
			}],
			stream: false
		});
	}
	/**
	* The serialized body of an edit: what to change, and the pictures to change.
	*
	* `images` is the OpenAI Images edit member (a JSON body, so each picture is
	* a data URL rather than a file part); `size`, `quality`, and `background`
	* mean the same thing here as on a generation.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded.
	* @returns the JSON body.
	*/
	editBody(request, pictures) {
		return JSON.stringify({
			model: request.model,
			prompt: request.prompt,
			n: 1,
			...request.size === void 0 ? {} : { size: request.size },
			...request.quality === void 0 ? {} : { quality: request.quality },
			...request.background === void 0 ? {} : { background: request.background },
			images: pictures.map((picture) => `data:${picture.mediaType};base64,${picture.data}`)
		});
	}
	/**
	* One refusal, carrying the status and the site's own words.
	* @param request - the attempt that was refused.
	* @param response - the site's answer.
	* @returns the error to throw.
	*/
	async refusal(request, response) {
		const detail = (await response.text()).slice(0, 400);
		return /* @__PURE__ */ new Error(`the site refused ${request.model} with HTTP ${String(response.status)}: ${detail}`);
	}
	/**
	* The chat-shaped channels: one request that answers the picture.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded.
	* @returns the picture reference, or undefined when the answer carries none.
	*/
	async chatReply(request, pictures) {
		const path = request.channel === "genai" ? `/v1beta/models/${request.model}:generateContent` : "/v1/chat/completions";
		const response = await postJson(request.send, `${this.deps.baseURL()}${path}`, {
			headers: this.requestHeaders(request),
			json: this.requestBody(request, pictures),
			signal: request.signal
		});
		if (!response.ok) throw await this.refusal(request, response);
		const billing = this.deps.billing?.();
		const settle = request.sessionId !== void 0 && billing !== void 0 ? await billing.received(request.sessionId, request.model, response.headers, request.key) : void 0;
		try {
			return extractImageReply(await response.json());
		} finally {
			settle?.();
		}
	}
	/**
	* The edit route: reference pictures on the surface the site checks for them.
	*
	* The answer is read the same way as a generation's — a picture now, or a
	* task id to poll when the model is one a task plugin claims — because the
	* route differs, not the currency of the reply.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded; never empty here.
	* @returns the picture reference the answer carries.
	*/
	async editReply(request, pictures) {
		const response = await postJson(request.send, `${this.deps.baseURL()}${EDITS_PATH}`, {
			headers: this.requestHeaders(request),
			json: this.editBody(request, pictures),
			signal: request.signal
		});
		if (EDIT_UNSUPPORTED_STATUS.has(response.status)) {
			await response.body?.cancel().catch(() => {});
			return this.imagesReply(request, pictures);
		}
		if (!response.ok) throw await this.refusal(request, response);
		const billing = this.deps.billing?.();
		const settle = request.sessionId !== void 0 && billing !== void 0 ? await billing.received(request.sessionId, request.model, response.headers, request.key) : void 0;
		try {
			const body = await response.json();
			const taskId = taskIdOf(body);
			if (taskId === void 0) return extractImageReply(body);
			return this.settleTask(request, taskId);
		} finally {
			settle?.();
		}
	}
	/**
	* The `images` channel: a durable task when the site runs one, the picture
	* itself when it does not.
	*
	* Which of the two an answer is, is the answer's own business — a task id
	* means polling, `data[]` means the picture is already here, and a 404 falls
	* back to the synchronous generation endpoint. Choosing by configuration would break
	* the moment the site ships or drops a task plugin.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded.
	* @returns the picture reference the answer carries.
	*/
	async imagesReply(request, pictures) {
		const submitted = await postJson(request.send, `${this.deps.baseURL()}${TASKS_PATH}`, {
			headers: this.requestHeaders(request),
			json: this.requestBody(request, pictures),
			signal: request.signal
		});
		if (submitted.status === 404) {
			await submitted.body?.cancel().catch(() => {});
			return this.syncImagesReply(request, pictures);
		}
		if (!submitted.ok) throw await this.refusal(request, submitted);
		const billing = this.deps.billing?.();
		const settle = request.sessionId !== void 0 && billing !== void 0 ? await billing.received(request.sessionId, request.model, submitted.headers, request.key) : void 0;
		try {
			const body = await submitted.json();
			const taskId = taskIdOf(body);
			if (taskId === void 0) return extractImageReply(body);
			return this.settleTask(request, taskId);
		} finally {
			settle?.();
		}
	}
	/**
	* The synchronous images route, for a site that answers 404 on submit.
	* @param request - the attempt.
	* @param pictures - reference pictures, already encoded.
	* @returns the picture reference the answer carries.
	*/
	async syncImagesReply(request, pictures) {
		const response = await postJson(request.send, `${this.deps.baseURL()}${GENERATIONS_PATH}`, {
			headers: this.requestHeaders(request),
			json: this.requestBody(request, pictures),
			signal: request.signal
		});
		if (!response.ok) throw await this.refusal(request, response);
		const billing = this.deps.billing?.();
		const settle = request.sessionId !== void 0 && billing !== void 0 ? await billing.received(request.sessionId, request.model, response.headers, request.key) : void 0;
		try {
			return extractImageReply(await response.json());
		} finally {
			settle?.();
		}
	}
	/**
	* Poll one submitted task until the site reports a terminal state.
	*
	* Polling is the only retry: a transient gateway failure or a dropped
	* connection re-reads the same task, so a flaky link never submits — and
	* bills — a second generation. The caller's budget is the exit; once it
	* fires the task keeps running on the site and is billed when it finishes.
	* @param request - the attempt that submitted the task.
	* @param taskId - the id the submit answer carried.
	* @returns the picture reference the finished task carries.
	* @throws {Error} when the task fails, disappears, or the budget runs out.
	*/
	async settleTask(request, taskId) {
		const poll = this.deps.poll?.() ?? {
			firstMs: POLL_FIRST_MS,
			maxMs: POLL_MAX_MS
		};
		const url = `${this.deps.baseURL()}${TASKS_PATH}/${encodeURIComponent(taskId)}`;
		let waitMs = poll.firstMs;
		for (;;) {
			await waitFor(waitMs, request.signal);
			waitMs = Math.min(poll.maxMs, waitMs + POLL_STEP_MS);
			let response;
			try {
				response = await request.send(url, {
					headers: this.pollHeaders(request),
					signal: request.signal
				});
			} catch (error) {
				if (request.signal.aborted) throw error;
				continue;
			}
			if (response.status === 404) throw new Error(`the site no longer has task ${taskId} (HTTP 404): its result expired or the account changed; submit again`);
			if (!response.ok) {
				if (!TRANSIENT_STATUS.has(response.status) || request.signal.aborted) throw await this.refusal(request, response);
				await response.body?.cancel().catch(() => {});
				continue;
			}
			const body = await response.json();
			const status = taskStatusOf(body);
			if (status === "SUCCESS") return extractImageReply(body);
			if (status === "FAILURE") throw new Error(`the site reported task ${taskId} as FAILURE: ${taskFailureReason(body)}`);
		}
	}
	/**
	* Fetch a generated picture from the short-lived URL some gateways answer with.
	* @param url - the site's result URL.
	* @param signal - the generation's cancellation and time budget.
	* @param send - the HTTP carrier the request used.
	* @returns the encoded picture.
	* @throws {Error} when the URL cannot be read.
	*/
	async download(url, signal, send) {
		const response = await send(url, { signal });
		if (!response.ok) throw new Error(`the generated image URL answered HTTP ${String(response.status)}`);
		return new Uint8Array(await response.arrayBuffer());
	}
};
/**
* The task id an answer carries, when it carries one.
* @param body - the parsed answer.
* @returns the id, or undefined when this was not a task answer.
*/
function taskIdOf(body) {
	if (typeof body !== "object" || body === null) return void 0;
	const id = body.task_id;
	return typeof id === "string" && id.length > 0 ? id : void 0;
}
/**
* The task state one answer carries, upper-cased.
* @param body - the parsed answer.
* @returns the state, or an empty string when the answer names none.
*/
function taskStatusOf(body) {
	if (typeof body !== "object" || body === null) return "";
	const status = body.status;
	return typeof status === "string" ? status.toUpperCase() : "";
}
/**
* Why the site reported a task as failed.
* @param body - the parsed task answer.
* @returns the site's own reason, or a generic one when it gave none.
*/
function taskFailureReason(body) {
	const record = typeof body === "object" && body !== null ? body : {};
	const error = record.error;
	const detail = typeof error === "object" && error !== null ? error.message : void 0;
	return ((typeof record.fail_reason === "string" && record.fail_reason.length > 0 ? record.fail_reason : typeof detail === "string" && detail.length > 0 ? detail : void 0) ?? "image generation failed").slice(0, 400);
}
/**
* Wait one poll interval, ending early when the generation is cancelled.
* @param ms - how long to wait; the tests pass zero to poll without waiting.
* @param signal - the generation's cancellation and time budget.
*/
async function waitFor(ms, signal) {
	if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : /* @__PURE__ */ new Error("the image generation was cancelled");
	if (ms <= 0) return;
	await new Promise((resolve, reject) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", cancel);
		};
		const cancel = () => {
			done();
			reject(signal.reason instanceof Error ? signal.reason : /* @__PURE__ */ new Error("the image generation was cancelled"));
		};
		const timer = setTimeout(() => {
			done();
			resolve();
		}, ms);
		signal.addEventListener("abort", cancel, { once: true });
	});
}
//#endregion
//#region src/host/image-settings.ts
/** Most picture models one save may enable. */
const MAX_MODELS$1 = 200;
/** Longest model or group name a save may carry, in characters. */
const MAX_NAME_LENGTH = 300;
/** The ratio caption the catalog stores in a route's description (`分组倍率 0.4x`). */
const RATIO_PATTERN$2 = /([0-9]+(?:\.[0-9]+)?)x/;
/**
* Fold the catalog's per-group routes into one entry per picture model.
* @param routes - every catalog route, chat models included.
* @returns one entry per picture model, in first-seen order.
*/
function imageCatalog(routes) {
	const byModel = /* @__PURE__ */ new Map();
	for (const route of routes) {
		if (!isImageModel(route.model, route.endpoints)) continue;
		const ratio = RATIO_PATTERN$2.exec(route.description)?.[1];
		const group = ratio === void 0 ? { group: route.group } : {
			group: route.group,
			ratio: `${ratio}x`
		};
		const entry = byModel.get(route.model);
		if (entry === void 0) byModel.set(route.model, {
			channels: [...route.endpoints ?? []],
			groups: [group]
		});
		else {
			entry.groups.push(group);
			for (const endpoint of route.endpoints ?? []) if (!entry.channels.includes(endpoint)) entry.channels.push(endpoint);
		}
	}
	return [...byModel].map(([model, entry]) => {
		const cheapest = entry.groups.reduce((low, group) => {
			if (group.ratio === void 0) return low;
			const value = Number.parseFloat(group.ratio);
			if (!Number.isFinite(value)) return low;
			return low === void 0 || value < low ? value : low;
		}, void 0);
		return {
			model,
			channel: imageChannel(entry.channels),
			groups: entry.groups,
			...cheapest === void 0 ? {} : { minRatio: cheapest }
		};
	});
}
/**
* Validate one `POST /neartoken/images` body against the catalog it must refer to.
*
* A model the site stopped offering, and a group that model no longer has, are
* both refusals: storing either would leave the tool pointing at a route the
* next call cannot use.
* @param value - the parsed request body.
* @param catalog - the picture models the site offers now.
* @returns the normalized patch, or undefined when the body cannot be stored.
*/
function parseImagePatch(value, catalog) {
	if (typeof value !== "object" || value === null) return void 0;
	const record = value;
	if (typeof record.enabled !== "boolean") return void 0;
	const raw = record.models;
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return void 0;
	const entries = Object.entries(raw);
	if (entries.length > MAX_MODELS$1) return void 0;
	const groups = new Map(catalog.map((entry) => [entry.model, new Set(entry.groups.map((group) => group.group))]));
	const models = {};
	for (const [model, group] of entries) {
		if (model.length === 0 || model.length > MAX_NAME_LENGTH) return void 0;
		if (typeof group !== "string" || group.length === 0 || group.length > MAX_NAME_LENGTH) return void 0;
		if (groups.get(model)?.has(group) !== true) return void 0;
		models[model] = group;
	}
	return {
		enabled: record.enabled,
		models
	};
}
/** The image setting's read and write faces, mounted on the settings routes. */
var NearTokenImageSettings = class {
	deps;
	/**
	* @param deps - the stored value, the catalog, and the profile entry a save writes.
	*/
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Read the setting beside the site's picture models.
	* @returns the stored state plus every picture model the site offers.
	*/
	async state() {
		const stored = this.deps.stored();
		return {
			enabled: stored.enabled,
			models: await this.deps.catalog(),
			selection: { ...stored.models }
		};
	}
	/**
	* Persist one setting.
	* @param patch - whether the tool is enabled and the group each model routes through.
	* @returns resolution after the profile write and its live application.
	* @throws {Error} when the composition has no settings service, so nothing could persist it.
	*/
	async save(patch) {
		const settings = this.deps.settings();
		if (settings === void 0) throw new Error("neartoken: image generation needs the settings service");
		await settings.update(this.deps.entryId, { imageGeneration: {
			enabled: patch.enabled,
			models: { ...patch.models }
		} });
	}
};
//#endregion
//#region src/host/image-tool.ts
/**
* The model-facing `generate_image` tool: one picture from a prompt, through
* whichever picture model and group the operator enabled.
*
* The choice of model belongs to the operator, not to the caller: a profile
* bills one group per model, and which group a picture costs from is a
* deployment decision. So the tool advertises no model list of its own — it
* calls the first enabled model unless the caller names one, and refuses a name
* outside the enabled set with the enabled set spelled out.
*
* The result is the image itself, committed to the attachment store first: a
* tool result must reference a durable object by the time the call is logged,
* and the bytes only exist in this process until then.
*
* @module
*/
/** File extension per accepted media type, so a stored picture has a name that matches its bytes. */
const EXTENSIONS = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif"
};
/**
* Slack between the generation budget and the tool-call deadline.
*
* The harness's timeout policy arms `timeoutMs` on `exec.signal` and, when it
* fires, replaces the result with a bare "tool call timed out". Keeping our own
* budget slightly shorter means the model usually gets the useful message — how
* long it waited, and that `imageTimeoutMs` is the knob — while the policy still
* catches a generation that ignores its abort.
*/
const DEADLINE_MARGIN_MS = 3e4;
/** Most reference pictures one call may carry: each rides the prompt as base64. */
const MAX_REFERENCE_IMAGES = 4;
/** Largest reference picture read from disk, before base64 expansion. */
const MAX_REFERENCE_BYTES = 20971520;
/**
* Choose the model and group one call uses.
* @param selection - the enabled models and their groups.
* @param requested - the model the caller named, when it named one.
* @returns the model and group to call.
* @throws {Error} when nothing is enabled, or the named model is not among them.
*/
function resolveImageModel(selection, requested) {
	const entries = Object.entries(selection);
	const [first] = entries;
	if (first === void 0) throw new Error("no image model is enabled: turn one on in Settings → NearToken → Image generation");
	const hit = requested === void 0 ? first : entries.find(([model]) => model === requested);
	if (hit === void 0) throw new Error(`"${String(requested)}" is not an enabled image model; enabled models: ${entries.map(([model]) => model).join(", ")}`);
	return {
		model: hit[0],
		group: hit[1]
	};
}
/**
* Format a generated picture as the model-facing envelope beside its image block.
* @param value - the generated image outcome.
* @returns the model-facing envelope; the picture itself rides the adjacent image block.
*/
function formatGenerateImageOutput(value) {
	return `<model>${value.model}</model>
<group>${value.group}</group>${value.path === void 0 ? "" : `
<path>${value.path}</path>`}
<type>image</type>
<content>
${value.image.mediaType} image, ${String(value.image.width)}x${String(value.image.height)} px, ${String(value.image.bytes)} bytes, generated from the prompt
</content>`;
}
/**
* Project one generated picture into its model-facing envelope and image.
* @param value - the generated image outcome.
* @returns the two content blocks a tool result carries.
*/
function generateImageContent(value) {
	return [{
		type: "text",
		text: formatGenerateImageOutput(value)
	}, {
		type: "image",
		attachment: {
			attachmentId: AttachmentId(value.image.attachmentId),
			mediaType: value.image.mediaType,
			bytes: value.image.bytes,
			width: value.image.width,
			height: value.image.height,
			name: value.image.name
		}
	}];
}
/**
* Resolve options for a filesystem call in the session's current directory.
* @param ctx - a context that may carry the working-directory service.
* @param exec - the current tool execution.
* @returns the resolution options, with no cwd when the service is absent.
*/
async function resolveOptions(ctx, exec) {
	const workingDirectory = ctx.get("workingDirectory");
	const cwd = workingDirectory === void 0 || exec.agent === void 0 ? void 0 : await workingDirectory.ensure(exec.agent, exec.signal);
	return {
		...cwd === void 0 ? {} : { cwd },
		signal: exec.signal
	};
}
/**
* Read the caller's reference pictures as data URLs, in the order given.
* @param ctx - a context carrying `fs`.
* @param exec - the current tool execution.
* @param paths - model-supplied file paths.
* @returns one payload per picture.
* @throws {Error} when a path cannot be read as a supported image.
*/
async function readReferences(ctx, exec, paths) {
	if (paths.length === 0) return [];
	if (paths.length > MAX_REFERENCE_IMAGES) throw new Error(`at most ${String(MAX_REFERENCE_IMAGES)} reference images per call; ${String(paths.length)} were given`);
	const fs = ctx.get("fs");
	if (fs === void 0) throw new Error("cannot read reference images: no filesystem service is mounted");
	const options = await resolveOptions(ctx, exec);
	const pictures = [];
	for (const requested of paths) {
		const target = await fs.resolve(requested, options);
		const info = await fs.stat(target, exec.signal);
		if (info === void 0) throw new Error(`cannot use "${target.displayPath}" as a reference image: not found`);
		if (info.type !== "file") throw new Error(`cannot use "${target.displayPath}" as a reference image: not a regular file`);
		const bytes = await fs.readBytes(target, exec.signal, MAX_REFERENCE_BYTES);
		const mediaType = sniffImageMediaType(bytes);
		if (mediaType === void 0) throw new Error(`cannot use "${target.displayPath}" as a reference image: not a PNG/JPEG/WebP/GIF file`);
		pictures.push({
			mediaType,
			data: Buffer.from(bytes).toString("base64")
		});
	}
	return pictures;
}
/**
* Write a generated picture beside the transcript copy.
*
* The file is created exclusively: an existing path is a refusal, never an
* overwrite, because the caller cannot see what it would destroy. Only a local
* backend can receive bytes — `ctx.fs` writes text, so the bytes go through the
* host's own file API against the path the backend resolved.
* @param ctx - a context carrying `fs`.
* @param exec - the current tool execution.
* @param requested - the model-supplied destination path.
* @param bytes - the picture to write.
* @returns the resolved display path the file was written to.
* @throws {Error} when the destination exists or cannot hold bytes.
*/
async function writePicture(ctx, exec, requested, bytes) {
	const fs = ctx.get("fs");
	if (fs === void 0) throw new Error("cannot write the picture: no filesystem service is mounted");
	const target = await fs.resolve(requested, await resolveOptions(ctx, exec));
	if (await fs.stat(target, exec.signal) !== void 0) throw new Error(`cannot write "${target.displayPath}": the path already exists; name a new file`);
	if (!fs.fileUrl(target).startsWith("file:")) throw new Error(`cannot write "${target.displayPath}": this filesystem backend does not accept a local file; the picture stays in the transcript as an attachment`);
	await writeFile(fs.processPath(target), bytes, { flag: "wx" });
	const written = await fs.stat(target, exec.signal);
	if (written !== void 0) ctx.emit("fs/observed", target, {
		kind: "present",
		version: written.version
	}, exec);
	return target.displayPath;
}
/**
* Register the `generate_image` tool.
* @param ctx - a context carrying `tools` and `attachments`.
* @param deps - the stored setting and the generation client.
* @returns the registration's disposer.
*/
function registerGenerateImageTool(ctx, deps) {
	return ctx.tools.register(defineTool({
		name: "generate_image",
		description: "Generate one image from a text prompt with the configured image model (the gpt-image, nano-banana, and gemini image families) and return the image itself. A call takes 20-60 seconds, and a queued or slow model can take minutes. Write the prompt as a full description of the picture you want; quoted text that must appear in the image is rendered by the model, but long lines may smear. Pass images to edit or compose from existing files and say what to keep and what to change; the first reference picture also sets the output aspect ratio. The available models are the ones the operator enabled in Settings → NearToken → Image generation.",
		parameters: {
			prompt: {
				type: "string",
				required: true,
				description: "What the picture should show. Detailed prompts work better than short ones."
			},
			model: {
				type: "string",
				description: "Enabled image model to use; omit to use the first enabled model."
			},
			size: {
				type: "string",
				description: "Requested size such as \"1024x1024\". Image-generation models only; a chat-completions model refuses it."
			},
			quality: {
				type: "string",
				enum: [
					"low",
					"medium",
					"high",
					"auto"
				],
				description: "Rendering quality: low is faster and cheaper, high costs more. Image-generation models only."
			},
			background: {
				type: "string",
				enum: [
					"transparent",
					"opaque",
					"auto"
				],
				description: "Transparent output is for logos and cut-outs. Image-generation models only."
			},
			images: {
				type: "array",
				items: { type: "string" },
				description: "Reference pictures to edit or compose from, as file paths read through the workspace. Put the picture that should set the aspect ratio first."
			},
			path: {
				type: "string",
				description: "Also write the picture to this path (relative to the workspace or absolute). The file must not exist yet. Omit to keep the image only in the transcript."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					model: {
						type: "string",
						required: true,
						description: "Bare model name that drew the picture."
					},
					group: {
						type: "string",
						required: true,
						description: "Catalog group the request routed through."
					},
					image: {
						type: "object",
						additionalProperties: false,
						required: true,
						properties: {
							attachmentId: {
								type: "string",
								required: true
							},
							mediaType: {
								type: "string",
								enum: [
									"image/png",
									"image/jpeg",
									"image/webp",
									"image/gif"
								],
								required: true
							},
							bytes: {
								type: "integer",
								required: true
							},
							width: {
								type: "integer",
								required: true
							},
							height: {
								type: "integer",
								required: true
							},
							name: {
								type: "string",
								required: true
							}
						}
					},
					path: {
						type: "string",
						description: "Where the picture was also written, when the caller named a path."
					}
				}
			},
			render: (_args, value) => generateImageContent(value),
			presentationMeta: (_args, value) => ({
				model: value.model,
				group: value.group
			})
		},
		timeoutMs: deps.timeoutMs() + DEADLINE_MARGIN_MS,
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			const settings = deps.settings();
			if (!settings.enabled) throw new Error("image generation is off: turn it on in Settings → NearToken → Image generation");
			const { model, group } = resolveImageModel(settings.models, args.model);
			const attachments = ctx.get("attachments");
			if (attachments === void 0) throw new Error("cannot generate an image: no attachment service is mounted");
			const references = await readReferences(ctx, exec, args.images ?? []);
			const generated = await deps.client.generate({
				model,
				group,
				prompt: args.prompt,
				...args.size === void 0 ? {} : { size: args.size },
				...args.quality === void 0 ? {} : { quality: args.quality },
				...args.background === void 0 ? {} : { background: args.background },
				...references.length === 0 ? {} : { images: references },
				signal: exec.signal
			});
			const name = `${model}.${EXTENSIONS[generated.mediaType]}`;
			const ref = await attachments.saveImage({
				data: generated.bytes,
				mediaType: generated.mediaType,
				name
			});
			const written = args.path === void 0 ? void 0 : await writePicture(ctx, exec, args.path, generated.bytes);
			return {
				model: generated.model,
				group: generated.group,
				image: {
					attachmentId: ref.attachmentId,
					mediaType: ref.mediaType,
					bytes: ref.bytes,
					width: ref.width,
					height: ref.height,
					name: ref.name ?? name
				},
				...written === void 0 ? {} : { path: written }
			};
		},
		presentCall(args) {
			return {
				card: "generic",
				title: `Generate image${args.model === void 0 ? "" : ` with ${args.model}`}`,
				kind: "other",
				rawInput: args.prompt
			};
		}
	}));
}
//#endregion
//#region src/host/audio-ref.ts
/** The element the envelope carries; JSON inside, so a name never breaks the attribute quoting. */
const ATTACHMENT = /<attachment>\{[^<]*\}<\/attachment>/;
/**
* The envelope line naming one stored clip.
* @param ref - the stored file.
* @param mediaType - the media type the clip was stored as.
* @returns the line a wire parses back.
*/
function audioAttachmentLine(ref, mediaType) {
	return `<attachment>${JSON.stringify({
		attachmentId: ref.attachmentId,
		name: ref.name,
		bytes: ref.bytes,
		mediaType
	})}</attachment>`;
}
/**
* Find the clip one content block names.
* @param block - one content block of any type.
* @returns the clip, or undefined when the block names none.
*/
function audioReferenceOf(block) {
	if (typeof block !== "object" || block === null) return void 0;
	const candidate = block;
	if (candidate.type !== "text" || typeof candidate.text !== "string") return void 0;
	const match = ATTACHMENT.exec(candidate.text);
	if (match === null) return void 0;
	try {
		const parsed = JSON.parse(match[0].slice(12, -13));
		if (typeof parsed.attachmentId !== "string" || typeof parsed.name !== "string" || typeof parsed.bytes !== "number" || typeof parsed.mediaType !== "string") return void 0;
		return {
			attachmentId: parsed.attachmentId,
			name: parsed.name,
			bytes: parsed.bytes,
			mediaType: parsed.mediaType
		};
	} catch {
		return;
	}
}
//#endregion
//#region src/host/audio-tool.ts
/**
* The model-facing `read_audio` tool: commit one audio file to the attachment
* store and hand it back as native audio input on every wire that speaks audio.
*
* The calling route must declare `audio` input, exactly as `read_image` requires
* `image`: a text-only model would receive the envelope and nothing it can hear.
*
* @module
*/
/** Audio formats by extension; the extension declares the media type, the bytes are stored verbatim. */
const AUDIO_EXTENSIONS = {
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".m4a": "audio/mp4",
	".aac": "audio/aac",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".opus": "audio/opus",
	".flac": "audio/flac",
	".weba": "audio/webm"
};
/** Largest clip one call commits, before base64 expansion (the upstream ceiling is 25 MB). */
const MAX_AUDIO_BYTES = 25165824;
/**
* The media type a path declares.
* @param filePath - the raw `file_path` argument.
* @returns the media type, or undefined for a path that does not claim audio.
*/
function audioMediaTypeForPath(filePath) {
	return AUDIO_EXTENSIONS[extname(filePath).toLowerCase()];
}
/**
* Format an audio read as the model-facing envelope, including the line the wires parse.
* @param value - the audio-read outcome.
* @returns the envelope the tool result carries.
*/
function formatAudioReadOutput(value) {
	return `<path>${value.path}</path>
<type>audio</type>
<content>
${value.audio.mediaType}, ${String(value.audio.bytes)} bytes; the audio itself is attached to this result as an input
</content>
${audioAttachmentLine(value.audio, value.audio.mediaType)}`;
}
function audioReadContent(value) {
	return [{
		type: "text",
		text: formatAudioReadOutput(value)
	}];
}
/**
* Refuse unless the calling route declares `audio` input.
* @param ctx - the plugin context used to resolve the optional `llm` service.
* @param exec - the tool-execution context supplying the calling agent.
* @param requestedPath - the raw path rendered in refusal messages.
*/
async function assertAudioCapableRoute(ctx, exec, requestedPath) {
	const routed = exec.agent?.session.requestHeader()?.config;
	const provider = routed?.provider ?? exec.agent?.options.provider;
	const model = routed?.model ?? exec.agent?.options.model;
	const llm = ctx.get("llm");
	if (provider === void 0 || model === void 0 || llm === void 0) throw new ToolContextUnavailableError(`cannot read "${requestedPath}" as audio: the current model route could not be resolved`);
	const active = await llm.resolveModelInfo(provider, model, exec.signal);
	if (active.inputModalities === void 0 || !active.inputModalities.includes("audio")) throw new ToolContextUnavailableError(`cannot read "${requestedPath}" as audio: model "${model}" does not declare audio input; switch to an audio-capable model to hear audio`);
}
/**
* Register the `read_audio` tool.
* @param ctx - a context carrying `tools`.
* @returns the registration's disposer.
*/
function registerReadAudioTool(ctx) {
	return ctx.tools.register(defineTool({
		name: "read_audio",
		description: "Read an audio file (MP3/WAV/M4A/OGG/OPUS/FLAC/AAC) and return it as audio input the model can hear. Before reading, prefer transcoding the clip to a small file first (for example a mono 16 kHz MP3 or WAV through ffmpeg) and read that copy: audio is billed per minute and large files fail to upload. The calling model must support audio input.",
		parameters: { file_path: {
			type: "string",
			required: true,
			description: "Path to the audio file, resolved by the filesystem backend."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true,
						description: "Canonical absolute path in the filesystem execution world."
					},
					audio: {
						type: "object",
						additionalProperties: false,
						required: true,
						properties: {
							attachmentId: {
								type: "string",
								required: true
							},
							name: {
								type: "string",
								required: true
							},
							bytes: {
								type: "integer",
								required: true
							},
							mediaType: {
								type: "string",
								required: true
							}
						}
					}
				}
			},
			render: (_args, value) => audioReadContent(value),
			presentationMeta: (_args, value) => ({ path: value.path })
		},
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			if (args.file_path.trim().length === 0) throw new ToolArgsError(["file_path must be a non-empty string"]);
			const mediaType = audioMediaTypeForPath(args.file_path);
			if (mediaType === void 0) throw new ToolArgsError([`read_audio accepts ${Object.keys(AUDIO_EXTENSIONS).join("/")} files; "${args.file_path}" declares no supported audio format`]);
			const attachments = ctx.get("attachments");
			if (attachments === void 0) throw new ToolContextUnavailableError(`cannot read "${args.file_path}" as audio: no attachment service is mounted`);
			await assertAudioCapableRoute(ctx, exec, args.file_path);
			const fs = ctx.get("fs");
			if (fs === void 0) throw new ToolContextUnavailableError(`cannot read "${args.file_path}" as audio: no filesystem service is mounted`);
			const workingDirectory = ctx.get("workingDirectory");
			const cwd = workingDirectory === void 0 || exec.agent === void 0 ? void 0 : await workingDirectory.ensure(exec.agent, exec.signal);
			const target = await fs.resolve(args.file_path, {
				...cwd === void 0 ? {} : { cwd },
				signal: exec.signal
			});
			const info = await fs.stat(target, exec.signal);
			if (info === void 0) throw new ToolArgsError([`cannot read "${target.displayPath}": not found`]);
			if (info.type !== "file") throw new ToolArgsError([`cannot read "${target.displayPath}": not a regular file`]);
			const data = await fs.readBytes(target, exec.signal, MAX_AUDIO_BYTES);
			const ref = await attachments.saveFile({
				data,
				name: basename(target.displayPath)
			});
			ctx.emit("fs/observed", target, {
				kind: "present",
				version: info.version
			}, exec);
			return {
				path: fs.processPath(target),
				audio: {
					attachmentId: ref.attachmentId,
					name: ref.name,
					bytes: ref.bytes,
					mediaType
				}
			};
		},
		presentCall(args) {
			return {
				card: "generic",
				title: `Read audio ${args.file_path}`,
				kind: "read",
				locations: [{ path: args.file_path }]
			};
		}
	}));
}
//#endregion
//#region src/host/receipt-batcher.ts
const SINGLE_CONCURRENCY = 2;
/** Batches receipt reads; see the module description. */
var ReceiptBatcher = class {
	deps;
	waiting = /* @__PURE__ */ new Map();
	timer;
	tail = Promise.resolve();
	unsupported = false;
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Ask for one request's receipt.
	* @returns the receipt, or `undefined` when the site has not settled it (or
	*   could not be reached).
	*/
	request(key, id) {
		const token = `${key}\u0000${id}`;
		const existing = this.waiting.get(token);
		if (existing !== void 0) return existing.promise;
		let resolve;
		const promise = new Promise((done) => {
			resolve = done;
		});
		this.waiting.set(token, {
			key,
			promise,
			resolve
		});
		this.timer ??= setTimeout(() => {
			this.flush();
		}, this.deps.windowMs ?? 40);
		return promise;
	}
	flush() {
		this.timer = void 0;
		const taken = [...this.waiting];
		this.waiting.clear();
		const byKey = /* @__PURE__ */ new Map();
		for (const [token, entry] of taken) {
			const id = token.slice(entry.key.length + 1);
			const list = byKey.get(entry.key) ?? [];
			list.push([id, entry]);
			byKey.set(entry.key, list);
		}
		const size = Math.max(1, this.deps.maxBatch ?? 50);
		for (const [key, list] of byKey) for (let at = 0; at < list.length; at += size) {
			const chunk = list.slice(at, at + size);
			this.tail = this.tail.then(() => this.run(key, chunk));
		}
	}
	async run(key, chunk) {
		try {
			if (!this.unsupported) {
				const found = await this.deps.batch(key, chunk.map(([id]) => id));
				if (found !== "unsupported") {
					for (const [id, entry] of chunk) entry.resolve(found?.get(id));
					return;
				}
				this.unsupported = true;
			}
			const queue = [...chunk];
			const worker = async () => {
				for (let next = queue.shift(); next !== void 0; next = queue.shift()) {
					const [id, entry] = next;
					entry.resolve(await this.deps.single(key, id).catch(() => void 0));
				}
			};
			await Promise.all(Array.from({ length: Math.min(SINGLE_CONCURRENCY, queue.length) }, worker));
		} catch {
			for (const [, entry] of chunk) entry.resolve(void 0);
		}
	}
};
//#endregion
//#region src/host/session-billing.ts
/**
* Per-session billing ledger backed by DSH `storageDomain` when available, with
* an in-memory fallback when storage is absent or fails to open.
*
* Only the Host sees raw request IDs and raw quota units. Keys are hashed with
* `HMAC-SHA256(apiKey, JSON.stringify([baseURL, sessionId]))` so records are
* isolated per site, credential, and session.
*
* @module
*/
/** Default backoff intervals (ms) when polling a request's billing receipt. */
const DEFAULT_SETTLE_WAITS = [
	250,
	1e3,
	3e3
];
/** Most rows one view probes, whatever range the client names. */
const MAX_PROBE_ROWS = 100;
function defaultActiveTurn(ctx, sessionId) {
	try {
		const session = ctx.sessionController?.getSession?.(sessionId);
		const turn = session?.activeTurn ?? session?.turn;
		return typeof turn === "number" && Number.isFinite(turn) ? turn : void 0;
	} catch {
		return;
	}
}
function toBillingCall(call, seq, formatCost) {
	const { time, model, quota, phase, group, groupRatio, frtMs, completionTokens, useTime } = call;
	const originalCost = quota !== void 0 && groupRatio !== void 0 && groupRatio > 0 ? formatCost(quota / groupRatio) : void 0;
	const ttftSec = frtMs !== void 0 && frtMs > 0 ? frtMs / 1e3 : void 0;
	let tps;
	if (completionTokens !== void 0 && completionTokens > 0 && useTime !== void 0 && useTime > 0) {
		const decodeSec = useTime - (ttftSec ?? 0);
		tps = completionTokens / (decodeSec > .1 ? decodeSec : useTime);
	}
	return {
		seq,
		time,
		model,
		pending: phase !== void 0 && quota === void 0,
		cost: formatCost(quota),
		...originalCost !== void 0 ? { originalCost } : {},
		...group !== void 0 ? { group } : {},
		...groupRatio !== void 0 && groupRatio > 0 ? { groupRatio } : {},
		...ttftSec !== void 0 ? { ttftSec } : {},
		...tps !== void 0 && Number.isFinite(tps) ? { tps } : {}
	};
}
/** One storage record per `(baseURL, apiKey, sessionId)` tuple. */
var SessionBilling = class {
	ctx;
	deps;
	ledgers = /* @__PURE__ */ new Map();
	storage;
	waits;
	constructor(ctx, deps) {
		this.ctx = ctx;
		this.deps = deps;
		this.waits = deps.waits ?? DEFAULT_SETTLE_WAITS;
		ctx.inject(["storageDomain"], (scope) => {
			const storage = scope.get("storageDomain");
			if (!storage?.open) return;
			const domain = Promise.resolve().then(() => storage.open({
				name: "neartoken_billing",
				version: 1,
				layout: "per-record",
				tables: { sessions: {} }
			}));
			this.storage = domain.then((db) => db.table("sessions")).catch((error) => {
				scope.logger.warn("neartoken: billing storage unavailable, falling back to memory", error);
			});
			scope.effect(() => async () => {
				this.storage = void 0;
				this.reset();
				await domain.then((db) => db.close(), () => {});
			}, "neartoken: billing storage");
		});
	}
	/** Drop every in-memory ledger (e.g., on disconnect or credential swap). */
	reset() {
		this.ledgers.clear();
	}
	async ledger(sessionId, key) {
		const id = createHmac("sha256", key).update(JSON.stringify([this.deps.baseURL(), sessionId])).digest("hex");
		const table = await this.storage;
		let book = this.ledgers.get(id);
		if (book === void 0) {
			let existing;
			try {
				existing = table?.get(id);
			} catch (error) {
				this.ctx.logger.warn("neartoken: failed to read billing history", error);
			}
			book = {
				id,
				table,
				calls: existing?.map((row) => ({ ...row })) ?? []
			};
			this.ledgers.set(id, book);
		}
		return book;
	}
	async save(book) {
		if (book.table === void 0) return;
		const rows = book.calls.filter((call) => call.phase !== "stream").map(({ phase: _phase, ...row }) => row);
		try {
			await book.table.put(book.id, rows);
		} catch (error) {
			this.ctx.logger.warn("neartoken: failed to persist billing ledger", error);
		}
	}
	/**
	* Record one accepted response. Returns a finalizer to run once the stream or
	* request completes; pass `discard = true` when a retry replaces the attempt.
	*/
	async received(sessionId, model, headers, key) {
		const turn = this.deps.activeTurn ? this.deps.activeTurn(sessionId) : defaultActiveTurn(this.ctx, sessionId);
		const book = await this.ledger(sessionId, key);
		const rawId = headers.get("x-oneapi-request-id")?.trim();
		const id = rawId && rawId.length > 0 ? rawId : void 0;
		if (id !== void 0 && book.calls.some((call) => call.id === id)) return Object.assign(() => {}, { usage: () => {} });
		const call = {
			...id !== void 0 ? { id } : {},
			time: Date.now(),
			...turn !== void 0 ? { turn } : {},
			model,
			phase: "stream"
		};
		book.calls.push(call);
		const usage = (echo) => {
			if (this.ledgers.get(book.id) !== book) return;
			this.apply(call, echo);
			if (echo.remaining !== void 0) this.deps.noteRemaining?.(echo.remaining);
		};
		const finish = (discard) => {
			if (this.ledgers.get(book.id) !== book) return;
			if (discard === true) {
				const index = book.calls.indexOf(call);
				if (index >= 0) book.calls.splice(index, 1);
				return;
			}
			call.phase = void 0;
			this.save(book);
			if (id !== void 0 && call.quota === void 0) this.settle(book, call, key, id, this.waits);
		};
		return Object.assign(finish, { usage });
	}
	apply(call, receipt) {
		call.quota = receipt.quota;
		if (receipt.group !== void 0) call.group = receipt.group;
		if (receipt.groupRatio !== void 0) call.groupRatio = receipt.groupRatio;
		if (receipt.frtMs !== void 0) call.frtMs = receipt.frtMs;
		if (receipt.completionTokens !== void 0) call.completionTokens = receipt.completionTokens;
		if (receipt.useTime !== void 0) call.useTime = receipt.useTime;
		call.probedAt = Date.now();
	}
	async settle(book, call, key, id, waits) {
		call.phase = "settling";
		try {
			for (const wait of waits) {
				if (wait > 0) await setTimeout$1(wait);
				if (this.ledgers.get(book.id) !== book) return;
				const receipt = await this.deps.fetchReceipt(key, id);
				if (receipt !== void 0 && Number.isFinite(receipt.quota)) {
					this.apply(call, receipt);
					await this.save(book);
					return;
				}
			}
		} catch {} finally {
			call.phase = void 0;
			call.probedAt ??= Date.now();
		}
	}
	/**
	* Ask the site, once, for the rows the reader can see. A row asked for a
	* receipt is not asked again: one with no receipt waits `PROBE_RETRY_MS`, one
	* that only lacks detail is left as it is.
	*/
	probeVisible(book, key, range) {
		const from = Math.max(0, Math.floor(range.from));
		const to = Math.min(book.calls.length - 1, Math.floor(range.to), from + MAX_PROBE_ROWS - 1);
		const now = Date.now();
		for (let at = from; at <= to; at += 1) {
			const call = book.calls[at];
			if (call.id === void 0 || call.phase !== void 0) continue;
			const missingDetails = call.group === void 0 && call.groupRatio === void 0 && call.frtMs === void 0;
			if (call.quota === void 0 ? call.probedAt === void 0 || now - call.probedAt >= 3e4 : missingDetails && call.probedAt === void 0) this.settle(book, call, key, call.id, [0]);
		}
	}
	/** Build the browser-facing billing view for one session. */
	async view(query) {
		const key = await this.deps.readKey();
		if (key === void 0) return {
			pending: false,
			settling: false
		};
		const book = await this.ledger(query.sessionId, key);
		if (query.visible !== void 0) this.probeVisible(book, key, query.visible);
		const last = book.calls.at(-1);
		return {
			pending: last?.phase !== void 0 && last.quota === void 0,
			settling: book.calls.some((call) => call.phase !== void 0),
			cost: this.deps.formatCost(last?.quota),
			balance: this.deps.balance(),
			billing: query.billing !== void 0 ? this.details(book.calls) : void 0
		};
	}
	details(calls) {
		const byTurn = /* @__PURE__ */ new Map();
		const seqOf = /* @__PURE__ */ new Map();
		calls.forEach((call, seq) => {
			seqOf.set(call, seq);
			const list = byTurn.get(call.turn) ?? [];
			list.push(call);
			byTurn.set(call.turn, list);
		});
		const sumCost = (rows) => {
			const total = rows.reduce((sum, row) => row.quota === void 0 ? sum : (sum ?? 0) + row.quota, void 0);
			return this.deps.formatCost(total);
		};
		const turns = Array.from(byTurn, ([turn, rows]) => ({
			...turn !== void 0 ? { turn } : {},
			cost: sumCost(rows),
			calls: rows.map((row) => toBillingCall(row, seqOf.get(row) ?? 0, this.deps.formatCost))
		}));
		return {
			since: calls[0]?.time,
			count: calls.length,
			settled: calls.filter((call) => call.quota !== void 0).length,
			total: sumCost(calls),
			turns
		};
	}
};
//#endregion
//#region src/host/privacy/mask.ts
/**
* Keys whose strings travel as written.
*
* A signature is issued for the text it signs and cannot survive a rewrite; ids
* are matched against another value by every character; a tool's name is what
* the upstream dispatches on. `prompt_cache_key` is this plugin's own session
* affinity and is already opaque.
*/
const KEPT = /* @__PURE__ */ new Set([
	"signature",
	"encrypted_content",
	"thought_signature",
	"thoughtSignature",
	"id",
	"ids",
	"tool_use_id",
	"call_id",
	"item_id",
	"file_id",
	"approval_request_id",
	"name",
	"namespace",
	"server_label",
	"server_name",
	"model",
	"type",
	"role",
	"previous_response_id",
	"prompt_cache_key",
	"media_type",
	"mime_type",
	"mimeType",
	"url",
	"image_url",
	"reasoning_effort",
	"effort",
	"status",
	"object",
	"event",
	"stop_reason",
	"finish_reason"
]);
/** Path members that hold a schema the upstream reads as structure. */
const SCHEMA_KEYS = /* @__PURE__ */ new Set([
	"parameters",
	"input_schema",
	"json_schema",
	"schema",
	"response_format"
]);
/**
* Whether one string travels as written.
* @param path - the keys leading to the value, outermost first.
* @param key - the key that holds it.
* @param value - the string itself.
* @returns true when the value must not be touched.
*/
function keep(path, key, value) {
	if (value.startsWith("data:")) return true;
	if (path.some((step) => SCHEMA_KEYS.has(step))) return true;
	if (path[0] === "tools") return key !== "description";
	return KEPT.has(key) || key.endsWith("_id");
}
/**
* Mask every maskable string of one decoded request body.
* @param body - the body the wire built; it is never mutated.
* @param vault - the value table to derive placeholders from.
* @param options - which rules run.
* @returns the masked copy and how many spans it replaced.
*/
function maskBody(body, vault, options) {
	const kinds = [];
	const walk = (value, path, key) => {
		if (typeof value === "string") {
			if (keep(path, key, value)) return value;
			const result = vault.mask(value, options);
			for (const span of result.spans) kinds.push(span.kind);
			return result.text;
		}
		if (Array.isArray(value)) return value.map((entry, index) => walk(entry, [...path, key], String(index)));
		if (typeof value === "object" && value !== null) {
			const out = {};
			for (const [member, entry] of Object.entries(value)) out[member] = walk(entry, [...path, key], member);
			return out;
		}
		return value;
	};
	const out = {};
	for (const [member, entry] of Object.entries(body)) out[member] = walk(entry, [], member);
	return {
		body: out,
		masked: kinds.length,
		kinds
	};
}
//#endregion
//#region src/host/privacy/arguments.ts
/** Argument names holding program source instead of data. */
const SOURCE_KEYS = /* @__PURE__ */ new Set(["code"]);
/**
* A value escaped for the inside of a JavaScript string literal.
* @param value - the original text.
* @returns the text with quotes, backslashes and line breaks escaped.
*/
function escaped(value) {
	return JSON.stringify(value).slice(1, -1);
}
/**
* Restore the placeholders one parsed node holds.
* @param node - the node to walk.
* @param key - the key that named it, or an empty string at the root.
* @param vault - the value table.
* @returns the same shape with its strings restored.
*/
function walk(node, key, vault) {
	if (typeof node === "string") return SOURCE_KEYS.has(key) ? vault.replace(node, escaped) : vault.restore(node);
	if (Array.isArray(node)) return node.map((item) => walk(item, key, vault));
	if (node === null || typeof node !== "object") return node;
	const out = {};
	for (const [name, value] of Object.entries(node)) out[name] = walk(value, name, vault);
	return out;
}
/**
* Restore the placeholders of one tool call's arguments.
* @param argumentsText - the arguments document the wire closed.
* @param vault - the value table.
* @returns the arguments a reader and the conversation history should hold.
*/
function restoreArguments(argumentsText, vault) {
	if (!argumentsText.includes("{{")) return argumentsText;
	let parsed;
	try {
		parsed = JSON.parse(argumentsText);
	} catch {
		return argumentsText;
	}
	return JSON.stringify(walk(parsed, "", vault));
}
//#endregion
//#region src/host/privacy/restore.ts
/** The first two characters of every placeholder. */
const OPEN = "{{";
/**
* Split one streamed text into what can be restored now and a tail that may be
* the beginning of a placeholder.
* @param text - the text accumulated for this stream position.
* @returns the part to restore and the tail to hold.
*/
function splitHeld(text) {
	const at = text.lastIndexOf(OPEN);
	if (at < 0) return {
		emit: text,
		hold: ""
	};
	if (text.indexOf("}}", at) >= 0) return {
		emit: text,
		hold: ""
	};
	if (text.length - at > 64) return {
		emit: text,
		hold: ""
	};
	return {
		emit: text.slice(0, at),
		hold: text.slice(at)
	};
}
/**
* Put one final block's text back to its values.
* @param block - the block the wire closed.
* @param vault - the value table.
* @returns the block a reader and the conversation history should hold.
*/
function restoreBlock(block, vault) {
	switch (block.type) {
		case "text": return {
			...block,
			text: vault.restore(block.text)
		};
		case "reasoning": return {
			...block,
			text: vault.restore(block.text)
		};
		case "tool-call": return {
			...block,
			arguments: restoreArguments(block.arguments, vault)
		};
		default: return block;
	}
}
/**
* Wrap one wire's chunk stream so the values masked on the way out come back.
* @param source - the wire's own stream.
* @param vault - the value table the request registered its values in.
* @returns the same stream with every known placeholder restored.
*/
async function* restoreStream(source, vault) {
	/** The tail held for one streaming position, by `type:index`. */
	const held = /* @__PURE__ */ new Map();
	const resume = (key, text) => {
		const { emit, hold } = splitHeld((held.get(key) ?? "") + text);
		if (hold === "") held.delete(key);
		else held.set(key, hold);
		return {
			emit: vault.restore(emit),
			rest: hold
		};
	};
	for await (const chunk of source) switch (chunk.type) {
		case "text-delta":
		case "reasoning-delta": {
			const { emit } = resume(`${chunk.type}:${chunk.index}`, chunk.text);
			if (emit !== "") yield {
				...chunk,
				text: emit
			};
			break;
		}
		case "block-end":
			for (const key of [...held.keys()]) if (key.endsWith(`:${chunk.index}`)) held.delete(key);
			yield {
				...chunk,
				block: restoreBlock(chunk.block, vault)
			};
			break;
		default: yield chunk;
	}
}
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
//#region src/host/privacy/placeholder.ts
/**
* Which placeholder stands in for which value.
*
* A placeholder is derived from the value itself with a keyed hash, so the same
* value always comes back as the same placeholder: a conversation re-sent turn
* after turn keeps the prefix its upstream cached, and a replayed thinking block
* still matches the signature that was issued for the text it was made from.
*
* @module
*/
/** The characters a derived code is spelled with: lower case, no padding. */
const CODE_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
/**
* Derive the code one value's placeholder carries.
* @param kind - what the value is, so a value found as two kinds keeps one code.
* @param value - the original text.
* @param key - the secret the code is keyed with.
* @returns eight characters of a base32 spelling of the keyed digest.
*/
function codeOf(kind, value, key) {
	const digest = createHmac("sha256", key).update(`${kind}\u0000${value}`, "utf8").digest();
	let code = "";
	for (let index = 0; code.length < 8; index += 1) code += CODE_ALPHABET[digest[index] % 32];
	return code;
}
/**
* The placeholder one value travels as.
* @param kind - what the value is.
* @param value - the original text.
* @param key - the secret the code is keyed with.
* @returns the placeholder, such as `{{EMAIL_k3v9x2mq}}`.
*/
function placeholderOf(kind, value, key) {
	return `{{${kind}_${codeOf(kind, value, key)}}}`;
}
//#endregion
//#region src/host/privacy/vault.ts
/** How many values one vault keeps before the oldest are dropped. */
const MAX_VALUES = 4096;
/**
* Find the same value in text a rule no longer recognizes, as a known value.
*
* The upstream answers "the password is {{SECRET_x}}", the agent reads the real
* value there, and the next turn sends that sentence back with the value in it —
* where no rule matches it. Matching what was masked before keeps it masked.
* @param text - the text to scan.
* @param known - the values the vault holds.
* @returns the spans found by value, never overlapping.
*/
function knownSpans(text, known) {
	const spans = [];
	for (const entry of known) {
		if (entry.value.length < 8) continue;
		let at = text.indexOf(entry.value);
		while (at >= 0) {
			spans.push({
				start: at,
				end: at + entry.value.length,
				kind: entry.kind
			});
			at = text.indexOf(entry.value, at + entry.value.length);
		}
	}
	return spans.sort((left, right) => left.start - right.start);
}
/** The in-memory value table, and the two directions over it. */
var PrivacyVault = class {
	key;
	/** Every known value, oldest first, so the oldest can be dropped. */
	known = /* @__PURE__ */ new Map();
	/** Placeholder to its entry, for the way back. */
	byPlaceholder = /* @__PURE__ */ new Map();
	/** How many times each kind was masked, for the session report. */
	counts = /* @__PURE__ */ new Map();
	/**
	* @param key - the secret placeholders are derived with.
	*/
	constructor(key) {
		this.key = key;
	}
	/**
	* Replace every private span of one text with its placeholder.
	* @param text - the text to mask.
	* @param options - which rules run.
	* @returns the masked text and the spans that were replaced.
	*/
	mask(text, options) {
		if (text === "") return {
			text,
			spans: []
		};
		const found = this.spansOf(text, options);
		if (found.length === 0) return {
			text,
			spans: []
		};
		let out = "";
		let cursor = 0;
		for (const span of found) {
			out += text.slice(cursor, span.start);
			out += this.placeholderFor(text.slice(span.start, span.end), span.kind);
			cursor = span.end;
		}
		out += text.slice(cursor);
		return {
			text: out,
			spans: found
		};
	}
	/**
	* Put every known placeholder in one text back to its value.
	*
	* A placeholder the vault does not know — one the upstream typed wrong, or one
	* left in a conversation this process never sent — stays exactly as it is:
	* guessing what it stood for would be worse than showing it.
	* @param text - the text to restore.
	* @returns the text with the placeholders it knows replaced.
	*/
	restore(text) {
		return this.replace(text, (value) => value);
	}
	/**
	* Rewrite every known placeholder in one text with what a caller makes of its value.
	*
	* A tool call needs the value escaped for the string it lands in, so the caller
	* chooses the form; prose takes the value itself.
	* @param text - the text to restore.
	* @param format - what to write in place of each known value.
	* @returns the text with the placeholders it knows replaced.
	*/
	replace(text, format) {
		if (text === "" || this.byPlaceholder.size === 0) return text;
		return text.replace(placeholderPattern(), (matched) => {
			const known = this.byPlaceholder.get(matched);
			return known === void 0 ? matched : format(known.value);
		});
	}
	/**
	* How many spans of each kind this process masked.
	* @returns the counts by kind.
	*/
	maskCounts() {
		return this.counts;
	}
	/**
	* The spans a mask pass replaces: what the rules find, then what is already
	* known and no rule recognized this time.
	* @param text - the text to scan.
	* @param options - which rules run.
	* @returns the spans, in ascending order and never overlapping.
	*/
	spansOf(text, options) {
		const byRule = findSpans(text, options);
		if (this.known.size === 0 || this.known.size > 512) return byRule;
		const extra = knownSpans(text, [...this.known.values()]);
		if (extra.length === 0) return byRule;
		const merged = [];
		for (const span of [...extra, ...byRule].sort((left, right) => left.start - right.start || left.end - right.end)) {
			const last = merged.at(-1);
			if (last !== void 0 && span.start < last.end) continue;
			merged.push(span);
		}
		return merged;
	}
	/**
	* The placeholder one value travels as, registering it in both directions.
	* @param value - the original text.
	* @param kind - what it is.
	* @returns the placeholder.
	*/
	placeholderFor(value, kind) {
		const existing = this.known.get(value);
		if (existing !== void 0) {
			this.counts.set(existing.kind, (this.counts.get(existing.kind) ?? 0) + 1);
			return existing.placeholder;
		}
		const entry = {
			placeholder: placeholderOf(kind, value, this.key()),
			value,
			kind
		};
		this.known.set(value, entry);
		this.byPlaceholder.set(entry.placeholder, entry);
		this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1);
		while (this.known.size > MAX_VALUES) {
			const oldest = this.known.keys().next();
			if (oldest.done === true) break;
			const dropped = this.known.get(oldest.value);
			this.known.delete(oldest.value);
			if (dropped !== void 0) this.byPlaceholder.delete(dropped.placeholder);
		}
		return entry.placeholder;
	}
};
//#endregion
//#region src/host/privacy/service.ts
/** How many conversations keep a report before the oldest is dropped. */
const MAX_REPORTS = 64;
/** The privacy feature: mask on the way out, restore on the way back. */
var PrivacyService = class {
	deps;
	/** The values this process has masked, in both directions. */
	vault;
	/** Counts per conversation key. */
	sessions = /* @__PURE__ */ new Map();
	/** The derivation secret, once {@link ready} resolved it. */
	key = "";
	/** The in-flight key read, so concurrent requests share one. */
	resolution;
	/**
	* @param deps - the switch and the derivation secret.
	*/
	constructor(deps) {
		this.deps = deps;
		this.vault = new PrivacyVault(() => this.key);
	}
	/**
	* Whether anything would be masked right now.
	* @returns true when the switch is on and at least one rule bucket is.
	*/
	enabled() {
		const settings = this.deps.settings();
		return settings.enabled && (settings.secrets || settings.personal || settings.paths || settings.words.length > 0);
	}
	/**
	* Resolve the derivation secret, once.
	* @returns after {@link PrivacyService} can derive placeholders.
	*/
	async ready() {
		this.resolution ??= this.deps.key().then((value) => {
			this.key = value;
		}).catch((error) => {
			this.resolution = void 0;
			throw error;
		});
		await this.resolution;
	}
	/**
	* Mask one request body.
	* @param body - the body a wire built.
	* @param sessionKey - the conversation the request belongs to, for the report.
	* @returns the body to send and how many spans it masked.
	*/
	maskBody(body, sessionKey) {
		if (!this.enabled()) return {
			body,
			masked: 0
		};
		const result = maskBody(body, this.vault, this.options());
		this.record(sessionKey, result.kinds);
		return {
			body: result.body,
			masked: result.masked
		};
	}
	/**
	* Mask one string that leaves through another door (a picture prompt, a search).
	* @param text - the string to mask.
	* @param sessionKey - the conversation it belongs to, when there is one.
	* @returns the masked string.
	*/
	maskText(text, sessionKey) {
		if (!this.enabled()) return text;
		const result = this.vault.mask(text, this.options());
		this.record(sessionKey, result.spans.map((span) => span.kind));
		return result.text;
	}
	/**
	* Wrap one chunk stream so the values masked on the way out come back.
	* @param source - the wire's own stream.
	* @returns the restoring stream.
	*/
	restore(source) {
		return restoreStream(source, this.vault);
	}
	/**
	* What one conversation has sent masked.
	* @param sessionKey - the conversation, or undefined for the running total.
	* @returns the counts by kind.
	*/
	report(sessionKey) {
		const source = sessionKey === void 0 ? this.vault.maskCounts() : this.sessions.get(sessionKey)?.byKind;
		const byKind = {};
		let total = 0;
		if (source === void 0) return {
			enabled: this.enabled(),
			total,
			byKind
		};
		for (const [kind, count] of source) {
			if (count <= 0) continue;
			byKind[kind] = count;
			total += count;
		}
		return {
			enabled: this.enabled(),
			total,
			byKind
		};
	}
	/**
	* The rule buckets in force.
	* @returns the options one mask pass reads.
	*/
	options() {
		const settings = this.deps.settings();
		return {
			secrets: settings.secrets,
			personal: settings.personal,
			paths: settings.paths,
			words: settings.words,
			allow: settings.allow
		};
	}
	/**
	* Add one pass's kinds to a conversation's counts.
	* @param sessionKey - the conversation; a request without one is only totalled.
	* @param kinds - what the pass masked.
	*/
	record(sessionKey, kinds) {
		if (sessionKey === void 0 || kinds.length === 0) return;
		let entry = this.sessions.get(sessionKey);
		if (entry === void 0) {
			entry = { byKind: /* @__PURE__ */ new Map() };
			this.sessions.set(sessionKey, entry);
			while (this.sessions.size > MAX_REPORTS) {
				const oldest = this.sessions.keys().next();
				if (oldest.done === true) break;
				this.sessions.delete(oldest.value);
			}
		}
		for (const kind of kinds) entry.byKind.set(kind, (entry.byKind.get(kind) ?? 0) + 1);
	}
};
//#endregion
//#region src/host/privacy/notice.ts
/**
* What the model is told about placeholders.
*
* The upstream never sees a real value, so the only way a model can use one is to
* pass the placeholder through. Left unsaid, a placeholder reads like a template
* variable to be built, escaped, or reconstructed — which is exactly what a model
* that cannot see the value will try.
*
* Registered with `interpolate: false`: the example placeholder in this text is
* literal, not a prompt variable.
*
* @module
*/
/** The prompt section that explains placeholders. */
const PRIVACY_NOTICE = [
	"Private values in this conversation are replaced by placeholders of the form {{KIND_xxxxxxxx}} before a request leaves the machine.",
	"A placeholder stands for the exact value it replaced. Wherever you need that value, pass the placeholder through unchanged.",
	"Never escape, split, join, decode, or reinterpret one, and never treat one as a template variable: a placeholder given as a tool argument reaches the tool as the real value.",
	"Placeholders also appear in tool output, where they mean the same thing."
].join(" ");
//#endregion
//#region src/host/session-key.ts
/**
* Derive the key one request should present for channel affinity.
* @param options - the harness request.
* @returns the session identity, or undefined when the request carries none.
*/
function sessionKeyOf(options) {
	const sessionId = options.sessionId;
	return sessionId === void 0 || sessionId === "" ? void 0 : sessionId;
}
/**
* Build the preference-lookup chain `[sessionId, parent, grandparent, ...]`.
* Stops at the first missing parent or cycle so a malformed header can never
* loop indefinitely.
* @param sessionId - the session initiating the lookup.
* @param parentOf - optional lookup returning a subagent's direct parent id.
* @returns ordered session ids from most specific to oldest ancestor.
*/
function sessionLineageOf(sessionId, parentOf) {
	if (sessionId === void 0 || sessionId === "") return [];
	const lineage = [];
	const seen = /* @__PURE__ */ new Set();
	let current = sessionId;
	while (current !== void 0 && current !== "" && !seen.has(current)) {
		seen.add(current);
		lineage.push(current);
		current = parentOf?.(current);
	}
	return lineage;
}
/**
* Return the first defined preference along a session lineage chain.
* @param lineage - ordered session ids from {@link sessionLineageOf}.
* @param read - synchronous preference reader for one session id.
* @returns the first matching value, or undefined when none of the chain set one.
*/
function resolveLineageChoice(lineage, read) {
	for (const id of lineage) {
		const value = read(id);
		if (value !== void 0) return value;
	}
}
//#endregion
//#region src/host/session-preference.ts
/**
* One conversation's own routing preference.
*
* The catalog advertises one row per model, so a model's group is a routing
* choice rather than part of its identity (see `adapter.ts`). Which group a
* conversation reaches is therefore a per-conversation fact, kept here: in
* memory for the request path and mirrored to one JSON file so a restart does
* not reset every conversation to the catalog's fallback.
*
* The same table serves the service tier a GPT conversation asks for; each
* kind of choice keeps its own file, so a damaged one never costs the other.
*
* @module
*/
/** File under the profile home a table uses when its composition names none. */
const DEFAULT_STORE_FILE = "neartoken-groups.json";
/** How many conversations keep a preference; the least recently chosen is dropped past it. */
const MAX_SESSIONS = 50;
/** The stored format version; a file carrying another is ignored. */
const STORE_VERSION = 1;
/**
* Narrow one stored row, dropping anything a hand-edited file could break.
* `group` is the field this table wrote before it served more than the group,
* so a file from that version still restores.
* @param value - one member of the `sessions` array.
* @returns the row, or undefined when it is not one.
*/
function asStoredValue(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const row = value;
	const { session, at } = row;
	const stored = typeof row.value === "string" ? row.value : row.group;
	if (typeof session !== "string" || session === "") return void 0;
	if (typeof stored !== "string" || stored === "") return void 0;
	const ref = typeof row.ref === "string" && row.ref !== "" ? row.ref : void 0;
	return {
		session,
		value: stored,
		...ref === void 0 ? {} : { ref },
		at: typeof at === "number" && Number.isFinite(at) ? at : 0
	};
}
/**
* Read the rows out of a parsed store file.
* @param parsed - whatever `JSON.parse` produced.
* @returns the usable rows, in file order.
*/
function rowsOf(parsed) {
	if (typeof parsed !== "object" || parsed === null) return [];
	const record = parsed;
	if (record.version !== STORE_VERSION) return [];
	const sessions = record.sessions;
	if (!Array.isArray(sessions)) return [];
	return sessions.flatMap((entry) => {
		const row = asStoredValue(entry);
		return row === void 0 ? [] : [row];
	});
}
/** The per-conversation preferences the provider routes by. */
var NearTokenSessionPreferences = class {
	deps;
	/** The live choices, keyed by conversation id. */
	entries = /* @__PURE__ */ new Map();
	/** In-flight first read; every caller waits on the same one. */
	loading;
	/** Whether the stored file was read; the request path never reads it twice. */
	loaded = false;
	/** Tail of the write queue, so two saves never interleave. */
	writing = Promise.resolve();
	/** @param deps - where the file lives and where failures are reported. */
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Read the stored file once. The request path waits on this before its first
	* {@link peek}, so a restarted process answers with the choices it saved.
	* @returns after the first read settled, whether or not it found a file.
	*/
	async ensureLoaded() {
		if (this.loaded) return;
		this.loading ??= this.restore().finally(() => {
			this.loaded = true;
			this.loading = void 0;
		});
		return this.loading;
	}
	/**
	* The value one conversation chose, as last saved.
	*
	* Synchronous by design: the request path calls this once per generation and
	* must not wait on the filesystem. Call {@link ensureLoaded} first.
	* @param session - the conversation id, when the request carries one.
	* @returns the chosen value, or undefined when this conversation chose none.
	*/
	peek(session) {
		return this.peekChoice(session)?.value;
	}
	/**
	* The value and the identity one conversation chose, as last saved.
	*
	* Reading counts as use: it moves the conversation to the young end of the
	* eviction order, so a conversation that keeps routing is never the one
	* dropped when the table is full.
	* @param session - the conversation id, when the request carries one.
	* @returns the choice, or undefined when this conversation chose none.
	*/
	peekChoice(session) {
		if (session === void 0 || session === "") return void 0;
		const entry = this.entries.get(session);
		if (entry === void 0) return void 0;
		this.touch(session, entry);
		return entry.ref === void 0 ? { value: entry.value } : {
			value: entry.value,
			ref: entry.ref
		};
	}
	/**
	* Record one conversation's choice and mirror the table to disk.
	* @param session - the conversation the choice belongs to.
	* @param value - the value to use from now on.
	* @param ref - the identity behind that value, when the caller knows one.
	* @returns after the write landed, or was found unnecessary.
	*/
	async set(session, value, ref) {
		if (session === "" || value === "") return;
		await this.ensureLoaded();
		const stored = {
			session,
			value,
			...ref === void 0 || ref === "" ? {} : { ref },
			at: Date.now()
		};
		this.entries.set(session, stored);
		this.evict();
		await this.persist();
	}
	/**
	* Move one entry to the young end of the eviction order.
	* @param session - the conversation that was just read.
	* @param entry - its stored row.
	*/
	touch(session, entry) {
		this.entries.set(session, {
			...entry,
			at: Date.now()
		});
	}
	/**
	* Forget one conversation's choice, when the value it named is gone.
	* @param session - the conversation to clear.
	* @returns after the write landed, or was found unnecessary.
	*/
	async clear(session) {
		await this.ensureLoaded();
		if (!this.entries.delete(session)) return;
		await this.persist();
	}
	/** Drop the least recently chosen rows past {@link MAX_SESSIONS}. */
	evict() {
		const excess = this.entries.size - MAX_SESSIONS;
		if (excess <= 0) return;
		const oldest = [...this.entries.values()].sort((left, right) => left.at - right.at);
		for (const stale of oldest.slice(0, excess)) this.entries.delete(stale.session);
	}
	/** Where the table lives, when the composition exposes a profile home. */
	path() {
		const home = this.deps.home();
		return typeof home === "string" && home !== "" ? join(home, this.deps.file ?? DEFAULT_STORE_FILE) : void 0;
	}
	/** Load the saved table, treating a missing or damaged file as empty. */
	async restore() {
		const path = this.path();
		if (path === void 0) return;
		let raw;
		try {
			raw = await readFile(path, "utf8");
		} catch (error) {
			if (error.code !== "ENOENT") this.deps.logger?.warn?.("neartoken: could not read the stored preferences", error);
			return;
		}
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch (_error) {
			return;
		}
		for (const row of rowsOf(parsed)) this.entries.set(row.session, row);
		this.evict();
	}
	/**
	* Mirror the live table to disk.
	*
	* Writes queue behind one another and each lands atomically: a reader (a
	* restarted process) must never open a half-written file.
	* @returns after this write landed, or was found unnecessary.
	*/
	persist() {
		const write = this.writing.then(async () => {
			const path = this.path();
			if (path === void 0) return;
			const staging = `${path}.tmp`;
			const sessions = [...this.entries.values()].sort((left, right) => left.at - right.at);
			try {
				await writeFile(staging, JSON.stringify({
					version: STORE_VERSION,
					sessions
				}), "utf8");
				await rename(staging, path);
			} catch (error) {
				this.deps.logger?.warn?.("neartoken: could not store the preferences", error);
			}
		});
		this.writing = write;
		return write;
	}
};
//#endregion
//#region src/host/model-caps.ts
/**
* What one site model name can actually do: whether it answers chat at all, and
* how much context it holds.
*
* The site is the only authority. `/api/pricing` answers everything an operator
* maintains in the New API console: `supported_endpoint_types` says which
* downstream surfaces the model serves, and `context_window` / `max_tokens` /
* `input_modalities` / `reasoning_levels` are the facts behind the picker (see
* the capacity section of `HANDOFF-new-api.md`). This plugin ships no model
* table of its own: a model the console does not describe is offered bare —
* configured context window, text-only input, no effort selector — instead of
* with capabilities nothing declared.
*
* The plugin configuration still sits on top (`modelOverrides` per bare model
* name, `defaultContextWindow` for everything else), so a value the console gets
* wrong can be corrected without publishing a new plugin version.
*
* @module
*/
/**
* Variants the site marks as unfit for coding: it pairs every such name with a
* twin that lacks the suffix, so offering both only invites a wrong pick.
*/
const CODING_VARIANT = /-c$/i;
/**
* Routes that carry a model name but never answer a chat request.
*
* A name convention, not capability metadata, and the only judge available: the
* site files its image, embedding, music, and video models under the same
* `openai` / `gemini` surfaces a chat model uses, because that is genuinely the
* path they are called on. So `supported_endpoint_types` cannot tell a chat
* model from a media model that shares the surface, and a model the console
* does not describe has no other declaration to read. Delete this pattern the
* day the site publishes the model's kind.
*/
const NON_TEXT = /(image|tts|transcribe|asr|embedding|lyria|midjourney|nano-banana|veo|imagen|dall-e|^sd\d)/i;
/**
* The downstream surfaces that answer a chat request. A model the site
* declares without any of these is a media, embedding, or rerank route, and the
* endpoint list is the site's own statement rather than a guess from the name.
*/
const CHAT_ENDPOINTS = /* @__PURE__ */ new Set([
	"openai",
	"openai-response",
	"anthropic",
	"gemini"
]);
/**
* Whether the catalog should offer this model at all.
*
* The site's declared endpoint types decide it. A model declared without any is
* a media route whatever its name looks like; a model whose declaration is
* missing entirely is offered, because a site too old to declare surfaces must
* not lose its whole catalog over it. Two name rules outlive every declaration:
* a media route filed under a chat surface (see {@link NON_TEXT}), and a
* coding-suffixed twin.
* @param model - a bare model name from the pricing endpoint.
* @param endpoints - the site's declared downstream surfaces, if any.
* @returns whether the model stays in the catalog.
*/
function isChatOffering(model, endpoints) {
	if (NON_TEXT.test(model) || CODING_VARIANT.test(model)) return false;
	if (endpoints === void 0 || endpoints.length === 0) return true;
	return endpoints.some((endpoint) => CHAT_ENDPOINTS.has(endpoint));
}
/**
* The input modalities one model accepts.
*
* The harness treats a declared modality list as the only permission a request
* has: the `read_image` tool refuses to load a file for a model without
* `image`, and a request carrying an image is rejected before it is sent. So
* this answers for every model — a model the site does not describe is stated as
* text-only rather than left unknown, which keeps an image out of a request that
* would fail.
*
* Priority: operator configuration, then the site's own statement, then text.
* @param sources - the two candidates supplied at call time.
* @returns the modalities, always including `text`.
*/
function inputModalitiesOf(sources = {}) {
	if (sources.declared !== void 0 && sources.declared.length > 0) return sources.declared;
	if (sources.reported !== void 0 && sources.reported.length > 0) return sources.reported;
	return ["text"];
}
/**
* The selectable reasoning levels for one model.
*
* Only an explicit answer counts. The site is where an operator declares which
* effort names a model takes; a model without that declaration is offered with
* no selector at all, because a level the upstream rejects turns every request
* into a 400.
* @param sources - the two candidates supplied at call time.
* @returns the level names in the site's order, or undefined when nothing names any.
*/
function reasoningLevels(sources = {}) {
	if (sources.declared !== void 0 && sources.declared.length > 0) return sources.declared;
	if (sources.reported !== void 0 && sources.reported.length > 0) return sources.reported;
}
/**
* Resolve one model's context window.
*
* A harness model without a context window loses automatic compaction entirely
* — the compaction backend refuses to size a summary budget it cannot bound —
* so this always answers, falling back to the configured capacity rather than
* declining. Priority: operator override, then the site's own declaration, then
* the configured fallback.
* @param sources - the three candidate answers.
* @returns a positive token count.
*/
function contextWindowOf(sources) {
	return sources.override ?? sources.reported ?? sources.fallback;
}
/**
* Resolve one model's maximum output tokens.
*
* Only an explicit answer counts: the site may route a name to a channel with a
* lower ceiling than the vendor states, so a guessed value would trade a
* truncated reply for a rejected request. Without an explicit answer the request
* omits the field and the upstream default applies.
* @param reported - what the site declared for this exact model.
* @param override - the operator's configuration for this bare model name.
* @returns the output ceiling, or undefined to leave it to the upstream.
*/
function maxTokensOf(reported, override) {
	return override ?? reported;
}
/**
* The level a request uses until the human picks another.
* @param levels - the model's selectable levels, which is never empty.
* @returns `medium` when offered, otherwise the least intensive level.
*/
function defaultReasoningLevel(levels) {
	if (levels.includes("medium")) return "medium";
	return levels[0] ?? "medium";
}
//#endregion
//#region src/host/model-labels.ts
/**
* The words the model picker shows for one catalog route.
*
* A catalog route is a (group, model) offering whose id is the wire identity
* (`"<group>::<model>"`), so a group's take on a model and the bare model are two
* different entries. Read side by side they used to be indistinguishable: the
* id is what the picker keys on, but a human picks by name. These functions
* only spell a route out — the id, the dispatch header, and the request body are
* untouched.
*
* @module
*/
/**
* The ratio the catalog carries in a route's description (`分组倍率 0.4x`).
* The description is the only place the multiplier travels; a group whose
* ratio the site never published has none.
*/
const RATIO_PATTERN$1 = /([0-9]+(?:\.[0-9]+)?)x/;
/** Display divisors: a capacity in tokens is stated in thousands. */
const TOKENS_PER_K = 1024;
/**
* The multiplier caption a route's description carries.
*
* The description is the only place the group's ratio travels (`分组倍率 0.4x`),
* so every surface that shows a multiplier reads it from here: the picker's
* caption, and the group level's own rows.
* @param description - the catalog description, absent when the entry has none.
* @returns the caption (`0.4x`), or undefined when the site published no ratio.
*/
function ratioCaption(description) {
	const ratio = description === void 0 ? void 0 : RATIO_PATTERN$1.exec(description)?.[1];
	return ratio === void 0 ? void 0 : `${ratio}x`;
}
/** Display name of each thinking-effort tier the site may declare. */
const EFFORT_LABELS = {
	disabled: "关闭",
	minimal: "最低",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "很高",
	max: "最高"
};
/**
* Fold one model's offerings into the level the group picker draws.
*
* The menu states what each offering costs, so two groups of one model are told
* apart by price as well as by name; the multiplier travels in the route
* description, which is the only place the site publishes it.
* @param offers - every offering of one model.
* @returns the group names, and the multipliers they state.
*/
function groupOffers(offers) {
	const ratios = {};
	for (const offer of offers) {
		const ratio = ratioCaption(offer.description);
		if (ratio !== void 0) ratios[offer.group] = ratio;
	}
	return {
		groups: offers.map((offer) => offer.group),
		ratios
	};
}
/**
* The caption under one route's name: which group, at what multiplier, with how
* much context. Each segment is left out when nothing states it, so a route the
* site never described shows its group alone rather than a row of guesses.
* @param route - the offering to caption.
* @returns `"<group> · <ratio>x · 上下文 <n>K"`, minus whatever is unknown.
*/
function modelDescription(route) {
	const parts = [route.group];
	const ratio = ratioCaption(route.description);
	if (ratio !== void 0) parts.push(ratio);
	if (route.contextWindow !== void 0 && route.contextWindow > 0) parts.push(`上下文 ${Math.round(route.contextWindow / TOKENS_PER_K)}K`);
	return parts.join(" · ");
}
/**
* The short name of one thinking-effort tier, for a selector that reads in
* Chinese. A tier this plugin does not know keeps the site's own spelling: a
* name translated by guesswork would hide which level was actually selected.
* @param effort - a level id the site declared.
* @returns the short display name.
*/
function effortLabel(effort) {
	return EFFORT_LABELS[effort] ?? effort;
}
//#endregion
//#region src/host/anti-degrade.ts
/**
* The anti-degradation switch: one paragraph of the harness system prompt,
* retold in Chinese for a Gemini model.
*
* The harness explains how to read `@`-prefixed paths in one English paragraph
* composed by `@deepseek-ai/dsh-file-reference`. Gemini models from the fourth
* generation onward follow that paragraph closely enough to lose quality on the
* rest of the system prompt, while the same guidance in Chinese costs nothing.
*
* With the switch on, every occurrence of that paragraph in a Gemini-4 request
* body — the system instruction, the conversation itself, and the tool
* descriptions — is replaced with its Chinese translation. The replacement is a
* plain substring on the SERIALIZED body: the request graph holds objects the
* harness handed over frozen (a tool's `parameters` schema among them), and
* writing a member back — even with the value it already had — throws
* "Cannot assign to read only property". A harness that rewords the paragraph
* simply stops being rewritten, which is the safe failure (a request the model
* already handles) rather than a half-translated one.
*
* @module
*/
/**
* The file-reference guidance exactly as the harness composes it.
*
* One literal on purpose: the whole swap is a substring match against it, so a
* wording change upstream surfaces as "nothing was replaced" instead of as a
* partially rewritten request.
*/
const FILE_REFERENCE_GUIDANCE = "Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file: use the read tool when its contents are needed, and do not claim to have inspected it before reading. @\"...\" quotes a path containing spaces.";
/** The same guidance in Chinese, every rule and the tool name preserved. */
const FILE_REFERENCE_GUIDANCE_ZH = "以 @ 为前缀的 token 是用户显式引用的路径。相对路径从工作区根目录解析；绝对路径标识主机上的文件或目录。末尾斜杠表示目录：当其内容重要时，列出该目录。其他均为文件：需要其内容时使用 read 工具，并且在读取之前不要声称已检查过它。@“…” 用于引用包含空格的路径。";
/**
* A string as it appears inside one serialized JSON body.
* @param text - the raw text.
* @returns the escaped form, without the surrounding quotes.
*/
function insideJson(text) {
	return JSON.stringify(text).slice(1, -1);
}
/** The English paragraph as a serialized body spells it. */
const ESCAPED_GUIDANCE = insideJson(FILE_REFERENCE_GUIDANCE);
/** The Chinese paragraph, escaped the same way, so the result stays valid JSON. */
const ESCAPED_GUIDANCE_ZH = insideJson(FILE_REFERENCE_GUIDANCE_ZH);
/**
* Rewrite one serialized request body so its file-reference guidance is Chinese.
*
* Done on the body text rather than on the request messages because the guidance
* travels in whichever member each wire chose — `systemInstruction` here, a
* `system` role message there — and because a JSON document is the one shape no
* caller can hand over frozen.
* @param json - the body `JSON.stringify` produced; read, never mutated.
* @returns the body carrying the Chinese guidance, or the same string when the
* paragraph is absent.
*/
function translateGuidance(json) {
	return json.replaceAll(ESCAPED_GUIDANCE, ESCAPED_GUIDANCE_ZH);
}
//#endregion
//#region src/host/sse.ts
/**
* The SSE plumbing the four wires share: turn a streaming body into `data:`
* payloads, and read JSON fields without trusting their type.
*
* Every value here comes off the wire, so nothing may be assumed: a field the
* gateway sends as `null` is as ordinary as one it omits, and reading through
* it would throw and kill the whole stream mid-answer.
*
* @module
*/
/**
* Read one JSON value as an object.
* @param value - any decoded JSON value.
* @returns the object, or undefined for null, an array, or a primitive.
*/
function asObject(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	return value;
}
/**
* Read one JSON value as an array of unknown entries.
* @param value - any decoded JSON value.
* @returns the array, or an empty array for anything else.
*/
function asArray(value) {
	return Array.isArray(value) ? value : [];
}
/**
* Read a finite number from an unknown field.
* @param value - the candidate.
* @returns the number, or undefined for anything else (including numeric strings).
*/
function numberOf(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/**
* Read a string from an unknown field.
* @param value - the candidate.
* @returns the string, or undefined.
*/
function stringOf(value) {
	return typeof value === "string" ? value : void 0;
}
/**
* Read one `data:` line.
* @param line - one raw line, already split at \n.
* @returns the payload text, or undefined when the line carries no data.
*/
function dataOf(line) {
	const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
	if (!trimmed.startsWith("data:")) return void 0;
	return trimmed.slice(5).trim();
}
/**
* Yield every `data:` payload of one SSE response, in arrival order.
*
* The `[DONE]` sentinel, comments, and blank lines are skipped. A payload split
* across two reads is reassembled, and a final payload with no trailing newline
* is still yielded: a stream that ends mid-line must not lose its last event.
* @param response - the streaming fetch response.
* @param signal - cancellation passthrough for the read loop.
* @returns the payload strings, `[DONE]` excluded.
*/
async function* sseData(response, signal) {
	if (response.body === null) return;
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	try {
		while (true) {
			if (signal?.aborted === true) return;
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const payload = dataOf(buffer.slice(0, newline));
				buffer = buffer.slice(newline + 1);
				newline = buffer.indexOf("\n");
				if (payload === void 0 || payload === "" || payload === "[DONE]") continue;
				yield payload;
			}
		}
		const tail = dataOf(buffer);
		if (tail !== void 0 && tail !== "" && tail !== "[DONE]") yield tail;
	} finally {
		reader.releaseLock();
	}
}
/**
* Unwrap one JSON `data:` payload.
* @param payload - the raw payload text.
* @returns the parsed object, or undefined when it is not a JSON object.
*/
function parseJsonObject(payload) {
	let parsed;
	try {
		parsed = JSON.parse(payload);
	} catch {
		return;
	}
	return asObject(parsed);
}
//#endregion
//#region src/host/wire-error.ts
/**
* Provider-neutral classification of a gateway refusal or transport failure.
*
* The retry plugin (dsh-llm-retry, shipped in the base bundle) executes the
* route's policy on every failed model request, and the default policy retries
* only the shared transient codes: RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT, and
* EMPTY_RESPONSE. A refusal thrown as PROVIDER_ERROR matches none of them, so
* a single transient gateway hiccup ended the whole turn — the "stops on the
* first error, never retries" behavior. Every refusal here is mapped onto the
* shared taxonomy instead, mirroring llm-deepseek's transport classification,
* so the retry policy sees the failure class it already knows how to wait out.
*
* @module
*/
/**
* Wording the gateway uses when a functionCall turn was not answered by the same
* number of functionResponse parts.
*
* A Gemini batch lands here whenever its results were sent one user turn each;
* no retry clears it, because the conversation that produced the refusal is
* replayed unchanged.
*/
const FUNCTION_RESPONSE_MISMATCH = /number of function response parts/iu;
/** What the user can do about a refusal the plugin itself cannot repair. */
const FUNCTION_RESPONSE_MISMATCH_HINT = " 提示：Gemini 原生协议下这批工具结果与调用对不上，重试不会成功；请升级 neartoken 插件，或换用别的模型后新开会话";
/**
* Wording the gateway uses when a replayed Gemini turn lost the signature its
* function calls must carry back.
*
* Only a turn whose signature was never recorded reaches this: the plugin
* sends the value the upstream issued or nothing at all, never a substitute,
* so the conversation cannot be repaired from this side.
*/
const MISSING_THOUGHT_SIGNATURE = /thought_signature/iu;
/** What the user can do about it. */
const MISSING_THOUGHT_SIGNATURE_HINT = " 提示：这轮工具调用没有记录上游签发的 thought_signature（旧会话、或中途换过模型），回放会被 Gemini 拒绝；插件不会伪造签名，请用该模型新开会话";
/**
* The code a New API site answers with when it suspended this account's model
* access over repeated upstream content-safety rejections.
*
* The fix lives in the site console, not in the key, so the refusal text says
* which of the two it is.
*/
const MODEL_ACCESS_RESTRICTED_CODE = "model_access_restricted";
/** What the account holder can do about that suspension. */
const MODEL_ACCESS_RESTRICTED_HINT = " 提示：站点已暂停该账号的模型访问（多次上游内容安全拒绝），与 API Key 无关；请登录站点控制台提交解除申请";
/** The `error` object of a gateway error body, when the body carries one. */
function errorObjectOf(body) {
	const parsed = parseJsonObject(body);
	if (typeof parsed !== "object" || parsed === null) return void 0;
	const error = parsed.error;
	if (typeof error !== "object" || error === null) return void 0;
	return error;
}
/**
* The provider's own message of a refusal, when the body carries one.
* @param body - the raw error response body.
* @returns the embedded `error.message`, or undefined.
*/
function embeddedMessage(body) {
	const message = errorObjectOf(body)?.message;
	return typeof message === "string" && message !== "" ? message : void 0;
}
/**
* Join a refusal's type, code, and message into the text the classifiers read.
*
* Called only after `errorObjectOf` proved the body carries one, so the
* fallthrough to the raw body covers a gateway that answered plain text.
* @param body - the raw error response body.
* @returns classification text, or the raw body when it is not an error object.
*/
function detailOf(body) {
	const error = errorObjectOf(body);
	return error === void 0 ? body : [
		error.type,
		error.code,
		error.message
	].filter((value) => typeof value === "string").join(" ");
}
/**
* Classify one gateway refusal (a non-2xx answer or a rejected body).
*
* Codes follow the shared taxonomy: AUTH only for credentials the gateway
* refused (401, `authentication_error`, `permission_error`), QUOTA for an
* exhausted balance, RATE_LIMIT for throttling, SERVER for the gateway's own
* failures, INVALID_REQUEST for a request it will always reject, and
* `HTTP_<status>` for anything else. A 403 stays distinct: a gateway answers
* it for a policy or account suspension as readily as for a bad key, and the
* client renders AUTH as "the API key is invalid", which would report a
* suspension as a credential problem. Only RATE_LIMIT and SERVER are transient
* by default; the policy provider owns the rest.
* @param body - the raw error response body.
* @param status - the HTTP status the gateway answered with.
* @param headers - the response headers, for `retry-after` and request identity.
* @returns the classified error; never retry-after longer than the caller is told about.
*/
function gatewayError(body, status, headers) {
	const error = errorObjectOf(body);
	const type = typeof error?.type === "string" ? error.type : "";
	const detail = detailOf(body);
	let code;
	if (status === 401 || type === "authentication_error" || type === "permission_error") code = "AUTH";
	else if (isQuotaExceededError(detail) || status === 402) code = "QUOTA";
	else if (status === 429 || type === "rate_limit_error") code = "RATE_LIMIT";
	else if (isContextWindowExceededError(detail)) code = "CONTEXT_WINDOW_EXCEEDED";
	else if (status === 400 || status === 413 || type === "invalid_request_error") code = "INVALID_REQUEST";
	else if (status >= 500 || type === "api_error" || type === "overloaded_error") code = "SERVER";
	else code = `HTTP_${status}`;
	const retry = headers?.get("retry-after");
	const delay = retry == null ? NaN : /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1e3 : Date.parse(retry) - Date.now();
	const id = headers?.get("request-id") ?? headers?.get("x-request-id");
	const hint = error?.code === MODEL_ACCESS_RESTRICTED_CODE ? MODEL_ACCESS_RESTRICTED_HINT : code === "INVALID_REQUEST" && MISSING_THOUGHT_SIGNATURE.test(detail) ? MISSING_THOUGHT_SIGNATURE_HINT : code === "INVALID_REQUEST" && FUNCTION_RESPONSE_MISMATCH.test(detail) ? FUNCTION_RESPONSE_MISMATCH_HINT : "";
	return new LlmError(`NearToken answered ${status}: ${(embeddedMessage(body) ?? body).slice(0, 500)}${hint}`, code, {
		status,
		...id == null ? {} : { requestId: ProviderRequestId(id) },
		...Number.isFinite(delay) && delay > 0 ? { providerRetryAfterMs: delay } : {}
	});
}
/**
* Classify a failure that arrived mid-stream, after the body was accepted.
*
* A stream that dies after a healthy start is a gateway-side failure: the
* request itself was valid, so the shared taxonomy carries it as SERVER and
* the default retry policy waits it out.
* @param detail - the failure text the stream carried.
* @returns the classified error.
*/
function streamFailure(detail) {
	return new LlmError(`NearToken answered with a stream failure: ${detail.slice(0, 500)}`, "SERVER");
}
/**
* Classify a transport-level failure: the request or its body read never
* finished.
*
* undici wraps the underlying cause in a `TypeError: fetch failed` before a
* response exists, and fails an established body read with a bare
* `TypeError: terminated` when the socket drops mid-answer; the chain is
* rendered into the message either way, so the real failure (DNS, TLS, reset,
* dropped socket) is not masked by the wrapper.
* @param error - the value the fetch or the body read rejected with.
* @returns the classified error, chained to the original.
*/
function transportFailure(error) {
	return new LlmError(`NearToken transport failed: ${errorChain(error).slice(0, 500)}`, "TRANSPORT", { cause: error });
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
//#region src/host/wire-call-id.ts
/**
* The id one tool call travels under on every model wire.
*
* The Responses wire caps `call_id` at 64 characters and chat completions caps
* `tool_call_id` the same way, while the messages API only tolerates
* `[A-Za-z0-9_-]`. The harness keeps whatever id produced its history, which
* includes composite ids such as `call_<call id>|<item id>` handed down by a
* provider that pairs its own item id with the wire call id — those run past
* the cap, and one such turn fails every request that replays it.
* @module
*/
/** The longest tool-call id the model APIs accept. */
const WIRE_CALL_ID_LIMIT = 64;
/** The characters every one of those APIs accepts in an id. */
const WIRE_CALL_ID_CHARS = /^[A-Za-z0-9_-]+$/;
/**
* Shorten one harness tool-call id to something the wire accepts.
*
* The replacement is a pure digest of the original, so a call and the result
* that answers it land on the same id without either pass carrying state: the
* assistant turn and the tool message are serialized separately.
* @param id - the harness tool-call id.
* @returns the id to send; unchanged when it is already acceptable.
*/
function wireCallId(id) {
	if (id.length <= WIRE_CALL_ID_LIMIT && WIRE_CALL_ID_CHARS.test(id)) return id;
	return `call_${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;
}
//#endregion
//#region src/host/wire-images.ts
/**
* Images inlined for one wire request.
*
* A harness message carries an image as a durable attachment reference, while
* every upstream protocol wants the bytes themselves — base64 in the body or a
* data URL. This module is the one place that reads them, so a wire never talks
* to the attachment store and cannot silently drop a picture it does not
* understand.
*
* Dropping was the previous behavior: the wires only flattened text blocks, so a
* pasted screenshot reached the model as nothing at all. A missing service or an
* unreadable attachment is now a failed request instead.
*
* @module
*/
/**
* Default request-image bounds.
*
* A model reads a picture through a fixed visual grid, so bytes past roughly
* 2048 pixels on the long edge buy no detail while still costing upload time and
* base64 in the prompt. 2 MiB is the ceiling the harness's own DeepSeek routes
* use for one encoded request image.
*/
const DEFAULT_IMAGE_REQUEST_POLICY = {
	maxEdge: 2048,
	maxBytes: 2097152
};
/**
* The images one block list carries, in message order.
*
* Message content is flat: a tool result keeps the blocks its tool rendered (a
* `read_image` result is a text envelope beside its image), so a picture a tool
* handed back sits at the top level exactly like a pasted screenshot.
* @param content - one message's content blocks.
* @param images - the request's inlined images.
* @returns every image in the list that carries inlined bytes, in order.
*/
function imagesIn(content, images) {
	const found = [];
	for (const block of content) {
		const image = imageOf(block, images);
		if (image !== void 0) found.push(image);
		const audio = audioReferenceOf(block);
		if (audio !== void 0) {
			const inlined = images.get(audio.attachmentId);
			if (inlined !== void 0) found.push(inlined);
		}
	}
	return found;
}
/** Whether one inlined attachment is audio rather than a picture. */
function isAudio(inlined) {
	return inlined.mediaType.startsWith("audio/");
}
/**
* The format name the chat-completions `input_audio` object states for one audio media type.
* @param mediaType - the clip's media type.
* @returns the extension-style format the upstream expects.
*/
function audioFormatOf(mediaType) {
	switch (mediaType) {
		case "audio/mpeg": return "mp3";
		case "audio/wav": return "wav";
		case "audio/mp4": return "mp4";
		case "audio/aac": return "aac";
		case "audio/ogg": return "ogg";
		case "audio/opus": return "opus";
		case "audio/flac": return "flac";
		case "audio/webm": return "webm";
		default: return mediaType.slice(6);
	}
}
/**
* The request dimensions one stored image is projected onto.
*
* The long edge is what a visual encoder resamples by, so the short edge follows
* it. An image already inside the bound keeps its own dimensions and the store
* then decides from the byte ceiling whether it has to encode anything at all.
* @param reference - the stored image's intrinsic dimensions.
* @param policy - the configured bounds.
* @returns integer dimensions no larger than the source, plus the byte ceiling.
*/
function requestTargetOf(reference, policy) {
	const longEdge = Math.max(reference.width, reference.height);
	if (longEdge <= policy.maxEdge) return {
		width: reference.width,
		height: reference.height,
		maxImageBytes: policy.maxBytes,
		imageTargetBytes: policy.maxBytes
	};
	const scale = policy.maxEdge / longEdge;
	return {
		width: Math.max(1, Math.floor(reference.width * scale)),
		height: Math.max(1, Math.floor(reference.height * scale)),
		maxImageBytes: policy.maxBytes,
		imageTargetBytes: policy.maxBytes
	};
}
/**
* Whether a store refused request-image projection itself.
* @param error - value caught from `readImageRequest`.
* @returns true for the attachment service's documented unsupported code.
*/
function isProjectionUnsupported(error) {
	return typeof error === "object" && error !== null && error.code === "ATTACHMENT_PROJECTION_UNSUPPORTED";
}
/**
* Read one image as the bytes this request should carry.
*
* The request version is preferred: the store downscales and re-encodes it
* within the target, so a 4K screenshot does not travel as 8 MiB of base64. A
* store without projection still has the normalized original, which is sent
* unchanged rather than failing the request.
* @param source - the attachment service.
* @param reference - the durable reference carried by the message.
* @param policy - the configured bounds.
* @param signal - the request's cancellation.
* @returns the bytes to inline and the media type they are.
* @throws {LlmError} when the bytes cannot be read at all.
*/
async function requestBytes(source, reference, policy, signal) {
	try {
		if (source.readImageRequest !== void 0) try {
			const version = await source.readImageRequest(reference, requestTargetOf(reference, policy), signal);
			return {
				data: version.data,
				mediaType: version.mediaType
			};
		} catch (error) {
			if (!isProjectionUnsupported(error)) throw error;
		}
		return {
			data: (await source.readImage(reference, signal)).data,
			mediaType: reference.mediaType
		};
	} catch (error) {
		throw LlmError.fromFailure({
			message: `cannot read attachment "${reference.attachmentId}" for this request: ${error instanceof Error ? error.message : String(error)}`,
			code: "ATTACHMENT_UNREADABLE"
		});
	}
}
/**
* Collect every image a request's messages carry, inlined for the wires.
* @param attachments - the attachment service, when the composition has one.
* @param messages - the request's conversation messages.
* @param signal - the request's cancellation.
* @param policy - the request-image bounds every picture is encoded to.
* @returns attachment id to base64 image; empty when the request carries none.
* @throws {LlmError} when a message carries an image that cannot be inlined.
*/
async function inlineImages(attachments, messages, signal, policy = DEFAULT_IMAGE_REQUEST_POLICY) {
	const references = [];
	const audio = [];
	for (const message of messages) for (const block of message.content) {
		const clip = audioReferenceOf(block);
		if (clip !== void 0) audio.push(clip);
		if (typeof block !== "object" || block === null) continue;
		const candidate = block;
		if (candidate.type !== "image" || candidate.attachment === void 0) continue;
		if (candidate.offloaded === true) continue;
		references.push(candidate.attachment);
	}
	if (references.length === 0 && audio.length === 0) return /* @__PURE__ */ new Map();
	if (attachments === void 0) throw LlmError.fromFailure({
		message: "this request carries an attachment but no attachment service is mounted, so the bytes cannot be read",
		code: "ATTACHMENTS_UNAVAILABLE"
	});
	const images = /* @__PURE__ */ new Map();
	for (const reference of references) {
		const id = String(reference.attachmentId);
		if (images.has(id)) continue;
		const bytes = await requestBytes(attachments, reference, policy, signal);
		images.set(id, {
			mediaType: bytes.mediaType,
			data: Buffer.from(bytes.data).toString("base64")
		});
	}
	await inlineAudio(attachments, audio, images, signal);
	return images;
}
/**
* Read every audio clip the request's tool results named into the inlined map.
* @param attachments - the attachment service, when the composition has one.
* @param audio - the clips named by tool-result envelopes, in message order.
* @param images - the request's inlined map, keyed by attachment id.
* @param signal - the request's cancellation.
* @throws {LlmError} when a clip cannot be read back.
*/
async function inlineAudio(attachments, audio, images, signal) {
	for (const clip of audio) {
		if (images.has(clip.attachmentId)) continue;
		if (attachments?.readFileStream === void 0) throw LlmError.fromFailure({
			message: `this request carries the audio attachment "${clip.attachmentId}" but no attachment service can read files back`,
			code: "ATTACHMENTS_UNAVAILABLE"
		});
		const chunks = [];
		try {
			for await (const chunk of attachments.readFileStream(clip, signal)) chunks.push(chunk);
		} catch (error) {
			throw LlmError.fromFailure({
				message: `cannot read audio attachment "${clip.attachmentId}" for this request: ${error instanceof Error ? error.message : String(error)}`,
				code: "ATTACHMENT_UNREADABLE"
			});
		}
		const data = Buffer.concat(chunks).toString("base64");
		images.set(clip.attachmentId, {
			mediaType: clip.mediaType,
			data
		});
	}
}
/**
* Find the inlined bytes behind one message block.
* @param block - one content block, of any type.
* @param images - the request's inlined images.
* @returns the image, or undefined when the block is not an inlined image.
*/
function imageOf(block, images) {
	if (typeof block !== "object" || block === null) return void 0;
	const candidate = block;
	if (candidate.type !== "image" || candidate.attachment?.attachmentId === void 0) return void 0;
	if (candidate.offloaded === true) return void 0;
	return images.get(String(candidate.attachment.attachmentId));
}
/**
* Render one image as the data URL every HTTP-shaped wire accepts.
* @param image - the inlined image.
* @returns the data URL.
*/
function dataUrlOf(image) {
	return `data:${image.mediaType};base64,${image.data}`;
}
//#endregion
//#region src/host/anthropic-wire.ts
/**
* The Anthropic messages wire: what a Claude model behind the gateway expects,
* and the SSE events it answers with, folded back into harness chunks.
*
* Two properties of the gateway shape this module:
*
* - Content block indexes arrive in the order the gateway opened them, which is
*   not fixed (a thinking block can precede the text block). Blocks are read by
*   the index the wire sent, never by a guessed position.
* - `message_start.usage` carries the gateway's own prompt estimate; the real
*   counts arrive with `message_delta`. Both are read, the later one winning.
*
* Prompt caching is explicit on this wire: Anthropic writes a cache entry only
* where a `cache_control` breakpoint marks the end of a prefix, and charges the
* whole prompt as fresh input without one. The harness replays the conversation
* on every call, so the breakpoints are placed once per request over the bytes
* the next call will reuse (see `serializeRequest`).
*
* The system prompt owns the `system` slot even when the query carries it as a
* leading system-role message, which is how a loop-built request delivers it
* (see `GenerateOptions`). Folded into the turn list instead, it would lose the
* slot the model weights as system, and its breakpoint would be the moving tail
* of the message list rather than a fixed end of the prompt prefix.
*
* @module
*/
/** The replay envelope kind this wire writes and reads. */
const REPLAY_KIND$2 = "neartoken-anthropic";
/** The only envelope version this build understands. */
const REPLAY_VERSION$2 = 1;
/**
* Flatten one message's text blocks.
* @param content - the message's content blocks.
* @returns the joined plain text.
*/
function textOf$3(content) {
	let text = "";
	for (const block of content) if (typeof block === "object" && block !== null && block.type === "text") text += block.text;
	return text;
}
/**
* The thinking blocks one assistant turn hands back, ready to send.
*
* Nothing is reconstructed here: each block's signature is read out of the
* turn's own replay state, and the text in front of it is the summary this
* harness already holds. An envelope this build cannot use — another wire's
* kind, another version, another provider route, another model, a signature
* that was never issued, or a count that does not match the blocks that were
* streamed — is dropped whole: a thinking block without its signature is worse
* than none at all, because the API refuses the turn outright.
* @param message - the durable assistant message.
* @param gate - the provider route and model this request asks for.
* @param content - the message's content blocks, in the order they streamed.
* @returns the thinking blocks to send ahead of the text and the calls.
*/
function replayThinking(message, gate, content) {
	const source = message.source;
	if (source?.kind !== "model" || source.replayState === void 0) return [];
	const recorded = decodeRoute(source.model ?? "").model;
	if (source.provider !== gate.provider || recorded !== gate.model) return [];
	const envelope = asObject(source.replayState);
	const response = asObject(envelope?.response);
	if (response?.kind !== REPLAY_KIND$2 || response.version !== REPLAY_VERSION$2) return [];
	const signatures = [];
	for (const raw of asArray(envelope?.blocks)) {
		const block = asObject(raw);
		if (block?.type !== "reasoning") continue;
		const signature = stringOf(block.signature);
		if (signature === void 0 || signature === "") return [];
		signatures.push(signature);
	}
	const texts = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const typed = block;
		if (typed.type === "reasoning") texts.push(typed.text ?? "");
	}
	if (signatures.length === 0 || signatures.length !== texts.length) return [];
	return texts.map((text, at) => ({
		type: "thinking",
		thinking: text,
		signature: signatures[at]
	}));
}
/**
* Map one harness message onto its Anthropic form.
*
* An assistant turn carries its thinking blocks back first, each with the
* signature the upstream issued: the API refuses a replayed turn whose thinking
* lost it, and a delivery of this trajectory is rejected for the same reason.
* @param message - one conversation message.
* @param gate - the provider route and model this request asks for.
* @param images - the request's inlined images.
* @returns the wire message, or undefined when it carries nothing.
*/
function serializeMessage$3(message, gate, images = /* @__PURE__ */ new Map()) {
	const content = message.content;
	switch (message.role) {
		case "user":
		case "system": {
			const text = textOf$3(content);
			const blocks = [];
			if (text !== "") blocks.push({
				type: "text",
				text
			});
			for (const block of content) {
				const image = imageOf(block, images);
				if (image !== void 0) blocks.push({
					type: "image",
					source: {
						type: "base64",
						media_type: image.mediaType,
						data: image.data
					}
				});
			}
			return blocks.length === 0 ? void 0 : {
				role: "user",
				content: blocks
			};
		}
		case "assistant": {
			const blocks = replayThinking(message, gate, content);
			const text = textOf$3(content);
			if (text !== "") blocks.push({
				type: "text",
				text
			});
			for (const block of content) {
				if (typeof block !== "object" || block === null) continue;
				const call = block;
				if (call.type !== "tool-call") continue;
				let input = {};
				try {
					input = call.arguments === void 0 || call.arguments === "" ? {} : JSON.parse(call.arguments);
				} catch {
					input = {};
				}
				blocks.push({
					type: "tool_use",
					id: call.id === void 0 ? void 0 : wireCallId(String(call.id)),
					name: call.name,
					input
				});
			}
			return blocks.length === 0 ? void 0 : {
				role: "assistant",
				content: blocks
			};
		}
		default: return;
	}
}
/**
* What a tool call whose result is missing reads as.
*
* Every call the harness sent is answered, but a replayed log, a fork seed, or a
* compacted history can lack the result. The messages API refuses a request whose
* `tool_use` has no answer, so the call is answered here instead of dropped.
*/
const MISSING_TOOL_RESULT = "No result was recorded for this tool call.";
/**
* The block one tool message contributes to the turn that answers its call.
*
* A tool result is itself a block list, so the pictures a tool handed back
* (read_image does exactly that) travel inside the result rather than being
* flattened into its text.
* @param message - the harness tool message.
* @param images - the request's inlined images.
* @returns the `tool_result` block.
*/
function toolResultBlock(message, images = /* @__PURE__ */ new Map()) {
	const content = message.content;
	const text = textOf$3(content);
	const pictures = imagesIn(content, images);
	if (pictures.length === 0) return {
		type: "tool_result",
		tool_use_id: wireCallId(String(message.toolCallId)),
		content: text
	};
	const blocks = text === "" ? [] : [{
		type: "text",
		text
	}];
	for (const image of pictures) {
		if (isAudio(image)) continue;
		blocks.push({
			type: "image",
			source: {
				type: "base64",
				media_type: image.mediaType,
				data: image.data
			}
		});
	}
	return {
		type: "tool_result",
		tool_use_id: wireCallId(String(message.toolCallId)),
		content: blocks
	};
}
/**
* The call ids one assistant turn asks the next turn to answer.
* @param turn - the serialized assistant turn.
* @returns the ids, in block order.
*/
function toolUseIds(turn) {
	const ids = [];
	for (const block of turn.content) if (block.type === "tool_use") ids.push(String(block.id));
	return ids;
}
/**
* Fold adjacent same-role turns into one.
*
* The messages API reads the conversation as one turn per role, and a gateway in
* front of it may not merge a repeated role itself. Inside a user turn the
* `tool_result` blocks come first: a result that follows text is refused.
* @param turns - the settled turns, in send order.
* @returns the merged messages, ready to send.
*/
function mergeAdjacent(turns) {
	const merged = [];
	for (const turn of turns) {
		const last = merged.at(-1);
		if (last === void 0 || last.role !== turn.role) {
			merged.push({
				role: turn.role,
				content: [...turn.content]
			});
			continue;
		}
		if (last.role === "assistant") {
			last.content.push(...turn.content);
			continue;
		}
		last.content.unshift(...turn.content.filter((block) => block.type === "tool_result"));
		last.content.push(...turn.content.filter((block) => block.type !== "tool_result"));
	}
	return merged.map((turn) => ({
		role: turn.role,
		content: turn.content
	}));
}
/**
* The breakpoint that marks a cacheable prefix end.
* @returns a fresh `cache_control` value; a new object each time, so no caller
* can mutate another block's mark through the shared one.
*/
function cacheBreakpoint() {
	return { type: "ephemeral" };
}
/**
* Mark the last block of the trailing messages as the end of a cacheable prefix.
*
* The next call replays every message this one sent, so the longest prefix the
* two share ends inside the final message. The message before it is marked as
* well: a turn that ends with a fresh user message leaves the previous call's
* trailing breakpoint on the second-to-last message, and a mark that misses
* costs a cache write rather than nothing.
* @param messages - the serialized conversation, in send order.
*/
function markTailBreakpoints(messages) {
	for (const message of messages.slice(-2)) {
		const blocks = message.content;
		if (!Array.isArray(blocks) || blocks.length === 0) continue;
		const last = blocks[blocks.length - 1];
		if (typeof last !== "object" || last === null) continue;
		last.cache_control = cacheBreakpoint();
	}
}
/**
* The effort the messages API accepts for one harness level.
*
* `minimal` is not a value the API knows; `low` is its floor.
* @param effort - the harness effort id.
* @returns the effort to send.
*/
function claudeEffort(effort) {
	return effort === "minimal" ? "low" : effort;
}
/**
* Serialize one harness request into an Anthropic messages body.
*
* The turn list is settled into the pairing the messages API checks: every
* `tool_use` of an assistant turn is answered by a `tool_result` in the single
* user turn that follows it, calls the harness never recorded a result for are
* answered with a placeholder, results are collected into one turn rather than
* one turn each (a parallel batch of calls and a split batch of results are
* refused as unpaired), and adjacent same-role turns are folded into one.
*
* Reasoning is requested as `thinking.type = "adaptive"` with the effort in
* `output_config`, which every Claude generation behind this gateway accepts.
* The older `thinking.type = "enabled"` budget form is not portable: models of
* the Claude 5 generation reject it outright ("requires adaptive thinking"),
* and an adaptive request still works on the older ones.
*
* `max_tokens` is only sent when the caller set one: the gateway does not
* require it, and inventing a cap would truncate long answers.
* @param options - the harness request.
* @param model - the real model id the provider should route to.
* @returns the ready-to-JSON body object.
*/
function serializeRequest$3(options, model, images = /* @__PURE__ */ new Map()) {
	const turns = [];
	const results = [];
	let open = [];
	let deferred = [];
	const settle = () => {
		if (results.length === 0 && open.length === 0) return;
		for (const id of open) results.push({
			type: "tool_result",
			tool_use_id: id,
			content: MISSING_TOOL_RESULT
		});
		for (const turn of deferred) results.push(...turn.content);
		turns.push({
			role: "user",
			content: results.splice(0, results.length)
		});
		open = [];
		deferred = [];
	};
	let system = options.system;
	const gate = {
		provider: options.provider,
		model
	};
	for (const message of options.messages) {
		if (message.role === "tool") {
			const callId = wireCallId(String(message.toolCallId));
			if (!open.includes(callId)) continue;
			results.push(toolResultBlock(message, images));
			open = open.filter((pending) => pending !== callId);
			if (open.length === 0) settle();
			continue;
		}
		if (message.role === "system" && system === void 0) {
			const text = textOf$3(message.content);
			if (text !== "") {
				system = text;
				continue;
			}
		}
		const turn = serializeMessage$3(message, gate, images);
		if (turn === void 0) continue;
		if (turn.role === "assistant") {
			settle();
			turns.push(turn);
			open = toolUseIds(turn);
			continue;
		}
		if (open.length > 0) {
			deferred.push(turn);
			continue;
		}
		turns.push(turn);
	}
	settle();
	const messages = mergeAdjacent(turns);
	const body = {
		model,
		messages,
		stream: true
	};
	const affinityKey = sessionKeyOf(options);
	if (affinityKey !== void 0) body.metadata = { user_id: affinityKey };
	if (options.reasoningEffort === "disabled") body.thinking = { type: "disabled" };
	else if (options.reasoningEffort !== void 0) {
		body.thinking = {
			type: "adaptive",
			display: "summarized"
		};
		body.output_config = { effort: claudeEffort(options.reasoningEffort) };
	}
	if (options.maxTokens !== void 0) body.max_tokens = options.maxTokens;
	if (options.temperature !== void 0) body.temperature = options.temperature;
	if (system !== void 0 && system.length > 0) body.system = [{
		type: "text",
		text: system,
		cache_control: cacheBreakpoint()
	}];
	if (options.tools !== void 0 && options.tools.length > 0) {
		const tools = options.tools.map((tool) => ({
			name: tool.name,
			description: tool.description,
			input_schema: tool.parameters
		}));
		const lastTool = tools[tools.length - 1];
		if (lastTool !== void 0) lastTool.cache_control = cacheBreakpoint();
		body.tools = tools;
	}
	if (options.stop !== void 0 && options.stop.length > 0) body.stop_sequences = options.stop;
	markTailBreakpoints(messages);
	return body;
}
/**
* Open (or re-open) the block a wire index refers to.
* @param state - the live assembly state.
* @param wireIndex - the index the wire used for this block.
* @param kind - the block kind the wire announced.
* @returns the block, and whether it was just opened.
*/
function open$2(state, wireIndex, kind) {
	const existing = state.blocks.get(wireIndex);
	if (existing !== void 0) return {
		block: existing,
		fresh: false
	};
	const block = {
		index: state.nextIndex,
		kind,
		id: "",
		name: "",
		body: ""
	};
	state.nextIndex += 1;
	state.blocks.set(wireIndex, block);
	return {
		block,
		fresh: true
	};
}
/**
* Fold one Anthropic event into the assembly state.
* @param payload - one SSE data payload.
* @param state - the live assembly state.
* @returns zero or more harness chunks. Text and reasoning blocks open on
* their first non-empty delta; tool calls open on `content_block_start`, which
* is where their id and name arrive.
*/
function* consume$3(payload, state) {
	const event = parseJsonObject(payload);
	if (event === void 0) return;
	const type = stringOf(event.type);
	if (type === "message_start") {
		const usage = asObject(asObject(event.message)?.usage) ?? {};
		state.usage = {
			input: numberOf(usage.input_tokens) ?? 0,
			cacheRead: numberOf(usage.cache_read_input_tokens) ?? 0,
			cacheWrite: numberOf(usage.cache_creation_input_tokens) ?? 0,
			output: numberOf(usage.output_tokens) ?? 0
		};
		return;
	}
	if (type === "content_block_start") {
		const wireIndex = numberOf(event.index) ?? 0;
		const block = asObject(event.content_block) ?? {};
		if (stringOf(block.type) === "tool_use") {
			const opened = open$2(state, wireIndex, "tool-call");
			if (opened.fresh) {
				opened.block.id = stringOf(block.id) ?? `tool_${wireIndex}`;
				opened.block.name = stringOf(block.name) ?? "";
				yield {
					type: "block-start",
					index: opened.block.index,
					blockType: "tool-call"
				};
			}
			return;
		}
		return;
	}
	if (type === "content_block_delta") {
		const wireIndex = numberOf(event.index) ?? 0;
		const delta = asObject(event.delta) ?? {};
		const kind = stringOf(delta.type);
		const known = state.blocks.get(wireIndex);
		if (kind === "text_delta") {
			const text = stringOf(delta.text) ?? "";
			if (text === "") return;
			const opened = known === void 0 ? open$2(state, wireIndex, "text") : {
				block: known,
				fresh: false
			};
			if (opened.fresh) yield {
				type: "block-start",
				index: opened.block.index,
				blockType: "text"
			};
			opened.block.body += text;
			yield {
				type: "text-delta",
				index: opened.block.index,
				text
			};
			return;
		}
		if (kind === "thinking_delta") {
			const text = stringOf(delta.thinking) ?? "";
			if (text === "") return;
			const opened = known === void 0 ? open$2(state, wireIndex, "reasoning") : {
				block: known,
				fresh: false
			};
			if (opened.fresh) yield {
				type: "block-start",
				index: opened.block.index,
				blockType: "reasoning"
			};
			opened.block.body += text;
			yield {
				type: "reasoning-delta",
				index: opened.block.index,
				text
			};
			return;
		}
		if (kind === "input_json_delta") {
			const partial = stringOf(delta.partial_json) ?? "";
			if (partial === "" || known === void 0 || known.kind !== "tool-call") return;
			known.body += partial;
			yield {
				type: "tool-call-delta",
				index: known.index,
				id: brandString(known.id),
				...known.name !== "" ? { name: known.name } : {},
				argumentsDelta: partial
			};
		}
		if (kind === "signature_delta") {
			const signature = stringOf(delta.signature);
			if (signature !== void 0 && signature !== "") state.signatures.set(wireIndex, signature);
		}
		return;
	}
	if (type === "message_delta") {
		const stop = stringOf(asObject(event.delta)?.stop_reason);
		if (stop !== void 0) state.finish = stop;
		const usage = asObject(event.usage);
		if (usage === void 0 || state.usage === null) return;
		state.usage.input = numberOf(usage.input_tokens) ?? state.usage.input;
		state.usage.cacheRead = numberOf(usage.cache_read_input_tokens) ?? state.usage.cacheRead;
		state.usage.cacheWrite = numberOf(usage.cache_creation_input_tokens) ?? state.usage.cacheWrite;
		state.usage.output = numberOf(usage.output_tokens) ?? state.usage.output;
	}
}
/**
* Build the envelope this stream stores for the next turn.
*
* One entry per emitted block, in the order the wire opened them. Only the
* thinking blocks carry a signature; a turn that streamed none, or one whose
* signature never arrived, is stored as nothing at all.
* @param state - the finished assembly state.
* @returns the versioned envelope, or undefined when there is nothing to replay.
*/
function replayOf$1(state) {
	const blocks = [];
	let signed = 0;
	const ordered = [...state.blocks.entries()].sort(([left], [right]) => left - right);
	for (const [wireIndex, block] of ordered) {
		if (block.kind !== "reasoning") {
			blocks.push({ type: block.kind });
			continue;
		}
		const signature = state.signatures.get(wireIndex);
		if (signature === void 0) return void 0;
		blocks.push({
			type: "reasoning",
			signature
		});
		signed += 1;
	}
	if (signed === 0) return void 0;
	return {
		response: {
			kind: REPLAY_KIND$2,
			version: REPLAY_VERSION$2
		},
		blocks
	};
}
/**
* Fold one Anthropic stop reason into a harness finish reason.
* @param reason - the raw stop_reason.
* @returns the finish reason.
*/
function finishOf$3(reason) {
	switch (reason) {
		case "tool_use": return { kind: "tool-calls" };
		case "max_tokens": return { kind: "max-tokens" };
		default: return { kind: "stop" };
	}
}
/**
* Parse one streamed Anthropic response into harness chunks.
* @param response - the streaming fetch response.
* @param signal - cancellation passthrough for the read loop.
* @returns the chunk stream.
*/
async function* parseSse$3(response, signal) {
	if (!response.ok || response.body === null) throw gatewayError(await response.text().catch(() => ""), response.status, response.headers);
	const state = {
		blocks: /* @__PURE__ */ new Map(),
		signatures: /* @__PURE__ */ new Map(),
		nextIndex: 0,
		usage: null,
		finish: null
	};
	for await (const payload of sseData(response, signal)) yield* consume$3(payload, state);
	for (const block of state.blocks.values()) {
		if (block.kind === "text") {
			yield {
				type: "block-end",
				index: block.index,
				block: {
					type: "text",
					text: block.body
				}
			};
			continue;
		}
		if (block.kind === "reasoning") {
			yield {
				type: "block-end",
				index: block.index,
				block: {
					type: "reasoning",
					text: block.body
				}
			};
			continue;
		}
		yield {
			type: "block-end",
			index: block.index,
			block: {
				type: "tool-call",
				id: brandString(block.id),
				name: block.name,
				arguments: block.body
			}
		};
	}
	if (state.usage !== null) yield {
		type: "usage",
		usage: {
			inputTokens: state.usage.input,
			outputTokens: state.usage.output,
			...state.usage.cacheRead > 0 ? { cacheReadTokens: state.usage.cacheRead } : {},
			...state.usage.cacheWrite > 0 ? { cacheWriteTokens: state.usage.cacheWrite } : {}
		}
	};
	const replay = replayOf$1(state);
	const finish = finishOf$3(state.finish);
	yield replay === void 0 ? {
		type: "finish",
		reason: finish
	} : {
		type: "finish",
		reason: finish,
		replayState: replay
	};
}
//#endregion
//#region src/host/genai-wire.ts
/**
* The Google genai wire: `models/{model}:streamGenerateContent`, whose
* `candidates[0].content.parts` arrive one SSE frame at a time.
*
* Function calls come back as whole `functionCall` parts rather than token
* deltas, so each one is emitted as a complete tool-call block. Sending a tool
* result back requires the function's own name, which the harness tool message
* does not carry: it is looked up from the assistant turn that called it.
*
* @module
*/
/** The replay envelope kind this wire writes and reads. */
const REPLAY_KIND$1 = "neartoken-genai";
/** The only envelope version this build understands. */
const REPLAY_VERSION$1 = 1;
/**
* The signature a model turn must hand back on one of its calls.
*
* Gemini 3 and later validate every replayed model turn that called a
* function: a turn whose call parts carry no `thoughtSignature` is refused
* with 400 "Function call is missing a thought_signature in functionCall
* parts". The value is opaque and cannot be derived, so it is kept exactly as
* the upstream issued it and never synthesised.
*
* The envelope's block entries are index-aligned with the turn's content
* blocks, because the harness drops a whole envelope whose entries do not line
* up with the blocks it assembled. An entry of another wire, another version,
* or the wrong length is therefore ignored entire.
*
* The turn is deliberately not gated on provider or model, unlike the messages
* and responses wires: live probes showed one signature staying valid across
* requests and across Gemini models, while a turn that dropped a valid
* signature fails outright. Gating here would manufacture the failure the
* envelope exists to prevent.
* @param message - one conversation message.
* @returns one entry per content block, or undefined when nothing replays.
*/
function replayBlocksOf(message) {
	const source = message.source;
	if (source?.kind !== "model" || source.replayState === void 0) return void 0;
	const envelope = asObject(source.replayState);
	const response = asObject(envelope?.response);
	if (response?.kind !== REPLAY_KIND$1 || response.version !== REPLAY_VERSION$1) return void 0;
	return asArray(envelope?.blocks);
}
/**
* Put the turn's signature back on every call part of that turn.
*
* The signature has to land on a `functionCall` part — a signature parked on a
* part of its own is refused — and the upstream may check any call part of the
* turn, so each one hands it back. A call that kept a signature of its own
* keeps that one instead. Blocks pair by position, so a batch keeps its
* pairing even when two calls name the same function.
* @param message - the durable assistant turn.
* @param content - its content blocks, in the order the turn streamed them.
* @param parts - its parts, already in wire order.
* @param callSlot - part index for each tool-call, keyed by its content index.
*/
function attachSignatures(message, content, parts, callSlot) {
	const blocks = replayBlocksOf(message);
	if (blocks === void 0 || blocks.length !== content.length) return;
	const own = /* @__PURE__ */ new Map();
	let turnSignature;
	for (const [index, slot] of callSlot) {
		const block = asObject(blocks[index]);
		const signature = block?.type === "tool-call" ? stringOf(block.signature) : void 0;
		if (signature === void 0 || signature === "") continue;
		own.set(slot, signature);
		turnSignature ??= signature;
	}
	if (turnSignature === void 0) return;
	for (const slot of callSlot.values()) parts[slot].thoughtSignature = own.get(slot) ?? turnSignature;
}
/**
* Flatten one message's text blocks.
* @param content - the message's content blocks.
* @returns the joined plain text.
*/
function textOf$2(content) {
	let text = "";
	for (const block of content) if (typeof block === "object" && block !== null && block.type === "text") text += block.text;
	return text;
}
/**
* Whether the upstream named the function a call or result part reports.
*
* Every genai `functionCall` and `functionResponse` carries its function name,
* so a part without one is broken rather than a call this wire could dispatch or
* replay.
* @param name - the value read from the part.
* @returns true when the value is a non-blank string, narrowing it to one.
*/
function hasFunctionName(name) {
	return typeof name === "string" && name.trim() !== "";
}
/**
* Whether one message carries nothing but text.
*
* The system slot holds text only, so a leading system message carrying any
* other block — an inline image, say — has to stay in `contents`, where every
* part survives as it was given.
* @param content - the message's content blocks.
* @returns true when every block is a text block.
*/
function textOnly(content) {
	return content.every((block) => {
		if (typeof block !== "object" || block === null) return false;
		return block.type === "text";
	});
}
/**
* Remove a replayed tool call the upstream never named, and the result it drew.
*
* A build of this wire before the stream-side name check assembled a call whose
* function name was empty. Gemini validates that name on every part, so the turn
* answers 400 "contents[N].parts[M].name is invalid" on every later request and
* the conversation cannot be continued at all. A nameless call names no tool, so
* the harness answered it with its own rejection and nothing ran: that pair is
* dropped, while the turn's text and its named calls replay unchanged.
* @param messages - the conversation to send.
* @returns the conversation without those pairs, or the input when it has none.
* @throws {LlmError} when a nameless call drew a result that is not a rejection:
* this wire cannot remove it without discarding a real tool result.
*/
function withoutNamelessToolCalls(messages) {
	const nameless = /* @__PURE__ */ new Set();
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		for (const block of message.content) {
			if (typeof block !== "object" || block === null) continue;
			const call = block;
			if (call.type !== "tool-call" || hasFunctionName(call.name)) continue;
			nameless.add(call.id === void 0 ? "" : String(call.id));
		}
	}
	if (nameless.size === 0) return messages;
	if (nameless.has("")) throw new LlmError("Gemini 会话历史里有一个既没有函数名、也没有调用 ID 的工具调用，无法安全移除。请从该工具轮之前分叉，或新开会话继续。", "INVALID_REQUEST");
	if (messages.some((message) => message.role === "tool" && nameless.has(String(message.toolCallId)) && message.isError !== true)) throw new LlmError("Gemini 会话历史里缺少函数名的工具调用，其结果不是执行前拒绝，无法安全移除。请从该工具轮之前分叉，或新开会话继续。", "INVALID_REQUEST");
	return messages.flatMap((message) => {
		if (message.role === "tool") return nameless.has(String(message.toolCallId)) ? [] : [message];
		if (message.role !== "assistant") return [message];
		const content = message.content.filter((block) => {
			if (typeof block !== "object" || block === null) return true;
			const call = block;
			return call.type !== "tool-call" || hasFunctionName(call.name);
		});
		return content.length === 0 ? [] : [{
			...message,
			content
		}];
	});
}
/**
* Collect every tool call name by its call id across the conversation.
*
* A genai `functionResponse` is matched to its call by function name, while the
* harness tool message only carries the call id, so the name has to be recovered
* from the assistant turn that issued it.
* @param messages - the whole conversation.
* @returns call id to function name.
*/
function toolNamesOf(messages) {
	const names = /* @__PURE__ */ new Map();
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		for (const block of message.content) {
			if (typeof block !== "object" || block === null) continue;
			const call = block;
			if (call.type !== "tool-call") continue;
			if (call.id !== void 0 && hasFunctionName(call.name)) names.set(String(call.id), call.name);
		}
	}
	return names;
}
/**
* Map one harness message onto its genai form.
* @param message - one conversation message.
* @param toolNames - call id to function name, for tool results.
* @param images - the request's inlined images.
* @param callIds - whether the model matches a response to its call by id.
* @returns the wire content, or undefined when it carries nothing.
*/
function serializeMessage$2(message, toolNames, images = /* @__PURE__ */ new Map(), callIds = false) {
	const content = message.content;
	switch (message.role) {
		case "user":
		case "system":
		case "developer": {
			const text = textOf$2(content);
			const parts = [];
			if (text !== "") parts.push({ text });
			for (const block of content) {
				const image = imageOf(block, images);
				if (image !== void 0) parts.push({ inlineData: {
					mimeType: image.mediaType,
					data: image.data
				} });
			}
			return parts.length === 0 ? void 0 : {
				role: "user",
				parts
			};
		}
		case "assistant": {
			const parts = [];
			const callSlot = /* @__PURE__ */ new Map();
			const text = textOf$2(content);
			if (text !== "") parts.push({ text });
			content.forEach((raw, index) => {
				if (typeof raw !== "object" || raw === null) return;
				const call = raw;
				if (call.type !== "tool-call") return;
				let args = {};
				try {
					args = call.arguments === void 0 || call.arguments === "" ? {} : JSON.parse(call.arguments);
				} catch {
					args = {};
				}
				const functionCall = {
					name: call.name,
					args
				};
				if (callIds && call.id !== void 0) functionCall.id = wireCallId(String(call.id));
				callSlot.set(index, parts.length);
				parts.push({ functionCall });
			});
			if (callSlot.size > 0) attachSignatures(message, content, parts, callSlot);
			return parts.length === 0 ? void 0 : {
				role: "model",
				parts
			};
		}
		case "tool": return {
			role: "user",
			parts: toolPartsOf(message, toolNames, images, callIds)
		};
		default: return;
	}
}
/**
* The parts one tool result contributes to the user turn that answers a call.
*
* A functionResponse carries JSON, not bytes: a picture a tool returned follows
* as its own inlineData part in the same user turn.
* @param message - the harness tool message.
* @param toolNames - call id to function name.
* @param images - the request's inlined images.
* @param callIds - whether the model matches a response to its call by id.
* @returns the parts, starting with the functionResponse.
*/
function toolPartsOf(message, toolNames, images, callIds) {
	const content = message.content;
	const callId = String(message.toolCallId);
	const functionResponse = {
		name: toolNames.get(callId) ?? callId,
		response: { result: textOf$2(content) }
	};
	if (callIds) functionResponse.id = wireCallId(callId);
	const parts = [{ functionResponse }];
	for (const image of imagesIn(content, images)) parts.push({ inlineData: {
		mimeType: image.mediaType,
		data: image.data
	} });
	return parts;
}
/**
* Thinking budget for one harness reasoning effort.
*
* genai takes a token budget rather than an effort name. Levels are only
* advertised for models whose catalog entry lists them, so a model that cannot
* think never receives this field.
* @param effort - the harness effort id.
* @returns the budget in tokens, or undefined when the effort is not a level.
*/
function thinkingBudget(effort) {
	switch (effort) {
		case "minimal": return 1024;
		case "low": return 2048;
		case "medium": return 8192;
		case "high": return 16384;
		case "xhigh": return 24576;
		case "max": return 32768;
		default: return;
	}
}
/**
* Whether a model takes a thinking level instead of a token budget.
*
* Gemini 4 dropped `thinkingBudget`; sending one answers 400 "Use thinking
* level instead". The level names it accepts are the effort ids themselves.
* @param model - the bare model id.
* @returns true for the level vocabulary.
*/
function usesThinkingLevel(model) {
	const major = /gemini-(\d+)/i.exec(model)?.[1];
	return major !== void 0 && Number(major) >= 4;
}
/**
* Whether a model takes an id on its function calls and responses.
*
* Gemini 3 added `id` to both, which is what tells two calls of the same
* function apart inside one batch; earlier generations match on the function
* name alone and refuse a member they do not declare. Gemma carries no version
* in its name and stays on the older form.
* @param model - the bare model id.
* @returns true for the generations that declare the field.
*/
function usesCallIds(model) {
	const major = /gemini-(\d+)/i.exec(model)?.[1];
	return major !== void 0 && Number(major) >= 3;
}
/**
* The `thinkingConfig` for one request, in the vocabulary the model speaks.
* @param model - the bare model id.
* @param effort - the harness reasoning effort, when one was chosen.
* @returns the config, or undefined when the model gets no thinking request.
*/
function thinkingConfigOf(model, effort) {
	if (effort === void 0 || effort === "disabled") return void 0;
	if (usesThinkingLevel(model)) return {
		thinkingLevel: effort === "minimal" ? "low" : effort,
		includeThoughts: true
	};
	const budget = thinkingBudget(effort);
	return budget === void 0 ? void 0 : {
		thinkingBudget: budget,
		includeThoughts: true
	};
}
/** JSON Schema members a Gemini function declaration refuses. */
const UNSUPPORTED_SCHEMA_MEMBERS = /* @__PURE__ */ new Set(["additionalProperties"]);
/**
* Copy one tool parameter schema without the members Gemini rejects.
*
* Declarations are an OpenAPI subset: a live request carrying
* `additionalProperties` is refused with 400 'Invalid JSON payload received.
* Unknown name "additionalProperties"', and harness tool schemas carry it, so
* it is dropped here instead of at every tool author. The input schema is
* frozen and is never mutated.
* @param schema - the harness tool's `parameters` schema.
* @returns a fresh schema in which every level is Gemini's subset.
*/
function geminiSchema(schema) {
	if (Array.isArray(schema)) return schema.map(geminiSchema);
	if (typeof schema !== "object" || schema === null) return schema;
	const out = {};
	for (const [key, value] of Object.entries(schema)) {
		if (UNSUPPORTED_SCHEMA_MEMBERS.has(key)) continue;
		out[key] = geminiSchema(value);
	}
	return out;
}
/**
* Serialize one harness request into a genai request body.
* @param options - the harness request.
* @param model - the real model id the provider should route to; genai carries
* it in the URL, so the body does not repeat it.
* @returns the ready-to-JSON body object.
*/
function serializeRequest$2(options, model, images = /* @__PURE__ */ new Map()) {
	const messages = withoutNamelessToolCalls(options.messages);
	const toolNames = toolNamesOf(messages);
	const callIds = usesCallIds(model);
	const systemTexts = [];
	if (options.system !== void 0 && options.system.length > 0) systemTexts.push(options.system);
	let start = 0;
	while (start < messages.length) {
		const message = messages[start];
		if (message.role !== "system") break;
		const content = message.content;
		if (!textOnly(content)) break;
		const text = textOf$2(content);
		if (text !== "") systemTexts.push(text);
		start += 1;
	}
	const systemText = systemTexts.join("\n\n");
	const contents = [];
	let batch = null;
	for (const message of messages.slice(start)) {
		if (message.role === "tool") {
			if (batch === null) {
				batch = [];
				contents.push({
					role: "user",
					parts: batch
				});
			}
			batch.push(...toolPartsOf(message, toolNames, images, callIds));
			continue;
		}
		batch = null;
		const wire = serializeMessage$2(message, toolNames, images, callIds);
		if (wire !== void 0) contents.push(wire);
	}
	const generationConfig = {};
	if (options.temperature !== void 0) generationConfig.temperature = options.temperature;
	if (options.maxTokens !== void 0) generationConfig.maxOutputTokens = options.maxTokens;
	if (options.stop !== void 0 && options.stop.length > 0) generationConfig.stopSequences = options.stop;
	const thinking = thinkingConfigOf(model, options.reasoningEffort);
	if (thinking !== void 0) generationConfig.thinkingConfig = thinking;
	const inSystemSlot = systemText !== "" && contents.length > 0;
	if (systemText !== "" && !inSystemSlot) contents.push({
		role: "user",
		parts: [{ text: systemText }]
	});
	const body = { contents };
	if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
	if (inSystemSlot) body.systemInstruction = { parts: [{ text: systemText }] };
	if (options.tools !== void 0 && options.tools.length > 0) body.tools = [{ functionDeclarations: options.tools.map((tool) => ({
		name: tool.name,
		description: tool.description,
		parameters: geminiSchema(tool.parameters)
	})) }];
	return body;
}
/**
* Allocate the next block index.
* @param state - the live assembly state.
* @param kind - the block kind being opened.
* @returns the new block.
*/
function open$1(state, kind) {
	const block = {
		index: state.nextIndex,
		kind,
		id: "",
		name: "",
		body: ""
	};
	state.nextIndex += 1;
	return block;
}
/**
* Fold the per-frame usage block, keeping the last non-zero counts.
*
* Every frame repeats `usageMetadata`, and the running counts are cumulative;
* a zero-valued frame must not erase what an earlier frame already reported.
* @param state - the live assembly state.
* @param value - the raw `usageMetadata` value.
*/
function absorbUsage(state, value) {
	const usage = asObject(value);
	if (usage === void 0) return;
	const cached = numberOf(usage.cachedContentTokenCount) ?? 0;
	const prompt = numberOf(usage.promptTokenCount) ?? 0;
	const output = numberOf(usage.candidatesTokenCount) ?? 0;
	const reasoning = numberOf(usage.thoughtsTokenCount);
	const previous = state.usage;
	state.usage = {
		input: prompt > 0 ? Math.max(0, prompt - cached) : previous?.input ?? 0,
		cached: cached > 0 ? cached : previous?.cached ?? 0,
		output: output > 0 ? output : previous?.output ?? 0,
		reasoning: reasoning !== void 0 && reasoning > 0 ? reasoning : previous?.reasoning
	};
}
/**
* Fold one genai frame into the assembly state.
* @param payload - one SSE data payload.
* @param state - the live assembly state.
* @returns zero or more harness chunks.
*/
function* consume$2(payload, state) {
	const frame = parseJsonObject(payload);
	if (frame === void 0) return;
	absorbUsage(state, frame.usageMetadata);
	const candidate = asObject(asArray(frame.candidates)[0]);
	if (candidate === void 0) return;
	for (const entry of asArray(asObject(candidate.content)?.parts)) {
		const part = asObject(entry);
		if (part === void 0) continue;
		const raw = stringOf(part.thoughtSignature);
		const issued = raw === void 0 || raw === "" ? null : raw;
		const text = stringOf(part.text);
		const thought = part.thought === true;
		if (text !== void 0 && text.length > 0) {
			if (issued !== null && state.pendingSignature === null) state.pendingSignature = issued;
			if (thought) {
				if (state.reasoning === null) {
					state.reasoning = open$1(state, "reasoning");
					yield {
						type: "block-start",
						index: state.reasoning.index,
						blockType: "reasoning"
					};
				}
				state.reasoning.body += text;
				yield {
					type: "reasoning-delta",
					index: state.reasoning.index,
					text
				};
			} else {
				if (state.text === null) {
					state.text = open$1(state, "text");
					yield {
						type: "block-start",
						index: state.text.index,
						blockType: "text"
					};
				}
				state.text.body += text;
				yield {
					type: "text-delta",
					index: state.text.index,
					text
				};
			}
			continue;
		}
		const call = asObject(part.functionCall);
		if (call === void 0) {
			if (issued !== null && state.pendingSignature === null) state.pendingSignature = issued;
			continue;
		}
		if (call.willContinue === true || asArray(call.partialArgs).length > 0) throw LlmError.fromFailure({
			message: "NearToken 的 Gemini 响应把一次工具调用拆成了多帧（functionCall.partialArgs / willContinue），这个形状没有实现合并，继续会把同一次调用的参数拆成多个工具调用。请重试当前消息。",
			code: "PROVIDER_ERROR"
		});
		const name = stringOf(call.name);
		if (!hasFunctionName(name)) throw LlmError.fromFailure({
			message: "NearToken 的 Gemini 响应含有缺少函数名的工具调用（functionCall.name 缺失、为空或不是字符串）。请重试当前消息。",
			code: "PROVIDER_ERROR"
		});
		const slot = state.toolBlocks.length;
		const id = stringOf(call.id) ?? `tool_${name}_${slot}`;
		const args = call.args === void 0 ? "{}" : JSON.stringify(call.args);
		const bound = issued ?? state.pendingSignature;
		const block = {
			...open$1(state, "tool-call"),
			id,
			name,
			body: args
		};
		if (bound !== null) {
			block.signature = bound;
			state.pendingSignature = null;
		}
		state.toolBlocks.push(block);
		yield {
			type: "block-start",
			index: block.index,
			blockType: "tool-call"
		};
		yield {
			type: "tool-call-delta",
			index: block.index,
			id: brandString(block.id),
			name,
			argumentsDelta: args
		};
	}
	const finish = stringOf(candidate.finishReason);
	if (finish !== void 0 && finish !== "") state.finish = finish;
}
/**
* Fold one genai finishReason into a harness finish reason.
* @param reason - the raw finishReason.
* @param hadToolCalls - whether any functionCall part was produced.
* @returns the finish reason.
*/
function finishOf$2(reason, hadToolCalls) {
	if (reason === "MAX_TOKENS") return { kind: "max-tokens" };
	if (hadToolCalls) return { kind: "tool-calls" };
	return { kind: "stop" };
}
/**
* Parse one streamed genai response into harness chunks.
* @param response - the streaming fetch response.
* @param signal - cancellation passthrough for the read loop.
* @returns the chunk stream.
*/
async function* parseSse$2(response, signal) {
	if (!response.ok || response.body === null) throw gatewayError(await response.text().catch(() => ""), response.status, response.headers);
	const state = {
		text: null,
		reasoning: null,
		toolBlocks: [],
		nextIndex: 0,
		usage: null,
		finish: null,
		pendingSignature: null
	};
	for await (const payload of sseData(response, signal)) yield* consume$2(payload, state);
	const ordered = [
		...state.text === null ? [] : [state.text],
		...state.reasoning === null ? [] : [state.reasoning],
		...state.toolBlocks
	].sort((left, right) => left.index - right.index);
	for (const block of ordered) {
		if (block.kind === "text") {
			yield {
				type: "block-end",
				index: block.index,
				block: {
					type: "text",
					text: block.body
				}
			};
			continue;
		}
		if (block.kind === "reasoning") {
			yield {
				type: "block-end",
				index: block.index,
				block: {
					type: "reasoning",
					text: block.body
				}
			};
			continue;
		}
		yield {
			type: "block-end",
			index: block.index,
			block: {
				type: "tool-call",
				id: brandString(block.id),
				name: block.name,
				arguments: block.body
			}
		};
	}
	if (state.usage !== null) yield {
		type: "usage",
		usage: {
			inputTokens: state.usage.input,
			outputTokens: state.usage.output,
			...state.usage.cached > 0 ? { cacheReadTokens: state.usage.cached } : {},
			...state.usage.reasoning !== void 0 ? { reasoningTokens: state.usage.reasoning } : {}
		}
	};
	if (state.pendingSignature !== null && state.toolBlocks.length > 0 && state.toolBlocks[0].signature === void 0) state.toolBlocks[0].signature = state.pendingSignature;
	const reason = finishOf$2(state.finish, state.toolBlocks.length > 0);
	const replay = ordered.some((block) => block.signature !== void 0) ? {
		response: {
			kind: REPLAY_KIND$1,
			version: REPLAY_VERSION$1
		},
		blocks: ordered.map((block) => ({
			type: block.kind,
			...block.signature === void 0 ? {} : { signature: block.signature }
		}))
	} : void 0;
	yield replay === void 0 ? {
		type: "finish",
		reason
	} : {
		type: "finish",
		reason,
		replayState: replay
	};
}
//#endregion
//#region src/host/responses-wire.ts
/**
* The OpenAI Responses wire: `POST /v1/responses`, whose SSE stream speaks in
* typed events (`response.output_text.delta`, `response.function_call_arguments.delta`,
* …) rather than chat deltas.
*
* @module
*/
/** The replay envelope kind this wire writes and reads. */
const REPLAY_KIND = "neartoken-responses";
/** The envelope version a turn kept on the client records. */
const REPLAY_VERSION = 1;
/**
* The envelope version a turn kept upstream records: nothing but the response
* id the next request names, because the reasoning items and the calls live on
* the site.
*/
const STATEFUL_VERSION = 2;
/**
* The source kind the harness gives the one user message a compaction leaves
* behind in place of the span it summarized.
*/
const COMPACT_CHECKPOINT_KIND = "compact-checkpoint";
/**
* Read one summary list off the wire or out of a stored envelope.
* @param value - the candidate summary value.
* @returns the entries, or undefined when the value is not a summary list.
*/
function summaryOf(value) {
	if (!Array.isArray(value)) return void 0;
	const summary = [];
	for (const raw of asArray(value)) {
		const entry = asObject(raw);
		const text = stringOf(entry?.text);
		if (entry?.type !== "summary_text" || text === void 0) return void 0;
		summary.push({
			type: "summary_text",
			text
		});
	}
	return summary;
}
/**
* Flatten one message's text blocks.
* @param content - the message's content blocks.
* @returns the joined plain text.
*/
function textOf$1(content) {
	let text = "";
	for (const block of content) if (typeof block === "object" && block !== null && block.type === "text") text += block.text;
	return text;
}
/**
* The reasoning items one assistant turn hands back, ready to send.
*
* Nothing is reconstructed here: the turn's own ciphertext is read out of its
* replay state. An envelope this build cannot use — another wire's kind,
* another version, another provider route, another model, or one whose
* ciphertext is missing — is dropped whole, because a reasoning item without
* its ciphertext is worse than none at all.
* @param message - the durable assistant message.
* @param gate - the provider route and model this request asks for.
* @returns the reasoning items in upstream order; empty when nothing replays.
*/
function replayItems(message, gate) {
	const source = message.source;
	if (source?.kind !== "model" || source.replayState === void 0) return [];
	const recorded = decodeRoute(source.model ?? "").model;
	if (source.provider !== gate.provider || recorded !== gate.model) return [];
	const envelope = asObject(source.replayState);
	const response = asObject(envelope?.response);
	if (response?.kind !== REPLAY_KIND || response.version !== REPLAY_VERSION) return [];
	const items = [];
	for (const raw of asArray(envelope?.blocks)) {
		const block = asObject(raw);
		if (block?.type !== "reasoning") continue;
		const encryptedContent = stringOf(block.encryptedContent);
		const summary = summaryOf(block.summary);
		if (encryptedContent === void 0 || encryptedContent === "" || summary === void 0) return [];
		const id = stringOf(block.id);
		items.push({
			type: "reasoning",
			...id === void 0 || id === "" ? {} : { id },
			summary,
			encrypted_content: encryptedContent
		});
	}
	return items;
}
/**
* Map one harness message onto its responses input items.
*
* An assistant turn that both speaks and calls tools expands to one message item
* followed by one `function_call` item per call. Its reasoning item goes back
* ahead of both, which is the order the upstream answered in.
* @param message - one conversation message.
* @param gate - the provider route and model this request asks for.
* @returns the items, empty when the message carries nothing.
*/
function serializeMessage$1(message, gate, images = /* @__PURE__ */ new Map()) {
	const content = message.content;
	switch (message.role) {
		case "user":
		case "system":
		case "developer": {
			const text = textOf$1(content);
			const parts = [];
			if (text !== "") parts.push({
				type: "input_text",
				text
			});
			for (const block of content) {
				const image = imageOf(block, images);
				if (image !== void 0) parts.push({
					type: "input_image",
					image_url: dataUrlOf(image)
				});
			}
			const hasImage = parts.some((part) => part.type === "input_image");
			return parts.length === 0 ? [] : [{
				role: "user",
				content: hasImage ? parts : text
			}];
		}
		case "assistant": {
			const text = textOf$1(content);
			const turn = text === "" ? [] : [{
				role: "assistant",
				content: text
			}];
			for (const block of content) {
				if (typeof block !== "object" || block === null) continue;
				const call = block;
				if (call.type !== "tool-call") continue;
				turn.push({
					type: "function_call",
					call_id: call.id === void 0 ? void 0 : wireCallId(String(call.id)),
					name: call.name,
					arguments: call.arguments ?? ""
				});
			}
			return turn.length === 0 ? [] : [...replayItems(message, gate), ...turn];
		}
		case "tool": return [{
			type: "function_call_output",
			call_id: wireCallId(String(message.toolCallId)),
			output: textOf$1(content)
		}];
		default: return [];
	}
}
/**
* Build the user item carrying the pictures a run of tool results returned.
*
* A function_call_output holds a string only, so the pictures follow as input
* the model reads the same way it reads a pasted screenshot.
* Audio rides the same item as an `input_audio` part whose bytes are a data
* URL under `audio_url`, with no `format` member (the Responses API's
* spelling; chat completions uses `input_audio.data` plus `format`). A `format`
* that disagrees with the data URL's media type is refused upstream.
* @param pictures - the run's pictures, in tool-result order.
* @returns one user item naming them and holding their bytes.
*/
function toolImagesItem(pictures) {
	return {
		role: "user",
		content: [{
			type: "input_text",
			text: "The tool results above included these media:"
		}, ...pictures.map((image) => isAudio(image) ? {
			type: "input_audio",
			audio_url: dataUrlOf(image)
		} : {
			type: "input_image",
			image_url: dataUrlOf(image)
		})]
	};
}
/**
* Serialize one run of messages into responses input items.
* @param messages - the messages to send, in order.
* @param gate - the provider route and model this request asks for.
* @param images - the images this request inlined, keyed by attachment id.
* @returns the items, in order.
*/
function inputItems(messages, gate, images) {
	const input = [];
	const pending = [];
	for (const message of messages) {
		if (pending.length > 0 && message.role !== "tool") {
			input.push(toolImagesItem(pending));
			pending.length = 0;
		}
		if (message.role === "tool") pending.push(...imagesIn(message.content, images));
		input.push(...serializeMessage$1(message, gate, images));
	}
	if (pending.length > 0) input.push(toolImagesItem(pending));
	return input;
}
/**
* The members every responses body carries, other than its input.
* @param options - the harness request.
* @returns the optional members this request states.
*/
function requestMembers(options) {
	const members = {};
	if (options.system !== void 0 && options.system.length > 0) members.instructions = options.system;
	if (options.tools !== void 0 && options.tools.length > 0) members.tools = options.tools.map((tool) => ({
		type: "function",
		name: tool.name,
		description: tool.description,
		parameters: tool.parameters
	}));
	if (options.temperature !== void 0) members.temperature = options.temperature;
	if (options.maxTokens !== void 0) members.max_output_tokens = options.maxTokens;
	if (options.reasoningEffort !== void 0) members.reasoning = options.reasoningEffort === "disabled" ? { effort: "disabled" } : {
		effort: options.reasoningEffort,
		summary: "concise"
	};
	return members;
}
/**
* The compaction checkpoint the history ends at, as the site's own id.
*
* A checkpoint replaces the span it summarized, so a turn recorded before one
* belongs to a chain that still holds everything the summary dropped. The id
* is what tells a turn from before a checkpoint apart from one after it.
* @param messages - the conversation to read, or the prefix of one.
* @returns the last checkpoint's id, the empty string for a checkpoint that
* carries none, or null when the history holds no checkpoint at all.
*/
function checkpointOf(messages) {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const source = messages[index].source;
		if (source?.kind !== COMPACT_CHECKPOINT_KIND) continue;
		return stringOf(source.compactionId) ?? "";
	}
	return null;
}
/**
* Find the response a stateful request continues.
*
* Only the latest assistant turn can be it: the request sends what came after
* that turn, and everything older already sits inside the stored one. A turn
* with nothing after it continues nothing either — there would be no input.
* @param messages - the request's conversation.
* @param gate - the provider route and model this request asks for.
* @returns the stored id and its position, or undefined when this request has
* to send the whole history.
*/
function previousTurn(messages, gate) {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		if (index === messages.length - 1) return void 0;
		const source = message.source;
		if (source?.kind !== "model" || source.replayState === void 0) return void 0;
		const recorded = decodeRoute(source.model ?? "").model;
		if (source.provider !== gate.provider || recorded !== gate.model) return void 0;
		const response = asObject(asObject(source.replayState)?.response);
		if (response?.kind !== REPLAY_KIND || response.version !== STATEFUL_VERSION) return void 0;
		if ((stringOf(response.checkpoint) ?? null) !== checkpointOf(messages)) return void 0;
		const id = stringOf(response.id);
		return id === void 0 || id === "" ? void 0 : {
			id,
			index
		};
	}
}
/**
* Serialize one harness request into a stateless responses body.
* @param options - the harness request.
* @param model - the real model id the provider should route to.
* @param images - the images this request inlined, keyed by attachment id.
* @returns the ready-to-JSON body object.
*/
function serializeRequest$1(options, model, images = /* @__PURE__ */ new Map()) {
	const gate = {
		provider: options.provider,
		model
	};
	const body = {
		model,
		input: inputItems(options.messages, gate, images),
		stream: true,
		store: false,
		...options.reasoningEffort === void 0 || options.reasoningEffort === "disabled" ? {} : { include: ["reasoning.encrypted_content"] }
	};
	const affinityKey = sessionKeyOf(options);
	if (affinityKey !== void 0) body.prompt_cache_key = affinityKey;
	return {
		...body,
		...requestMembers(options)
	};
}
/**
* Serialize one harness request into a stateful responses body.
*
* The site holds the conversation, so a request that follows a turn it stored
* names that turn and sends only what came after it. The reasoning items the
* stateless path replays are not sent: they live on the site with everything
* else, and the ciphertext that makes them replayable is never requested here.
* @param options - the harness request.
* @param model - the real model id the provider should route to.
* @param images - the images this request inlined, keyed by attachment id.
* @returns the ready-to-JSON body object.
*/
function serializeStatefulRequest(options, model, images = /* @__PURE__ */ new Map()) {
	const gate = {
		provider: options.provider,
		model
	};
	const previous = previousTurn(options.messages, gate);
	const body = {
		model,
		input: inputItems(previous === void 0 ? options.messages : options.messages.slice(previous.index + 1), gate, images),
		stream: true,
		store: true,
		...previous === void 0 ? {} : { previous_response_id: previous.id }
	};
	const affinityKey = sessionKeyOf(options);
	if (affinityKey !== void 0) body.prompt_cache_key = affinityKey;
	return {
		...body,
		...requestMembers(options)
	};
}
/**
* Allocate the next block index.
* @param state - the live assembly state.
* @param kind - the block kind being opened.
* @returns the new block.
*/
function open(state, kind) {
	const block = {
		index: state.nextIndex,
		kind,
		id: "",
		name: "",
		body: ""
	};
	state.nextIndex += 1;
	return block;
}
/**
* Fold one responses usage object into harness token accounting.
* @param value - the raw `response.usage` value.
* @returns the usage, or undefined when the field is absent or not an object.
*/
function usageOf(value) {
	const usage = asObject(value);
	if (usage === void 0) return void 0;
	const cached = numberOf(asObject(usage.input_tokens_details)?.cached_tokens) ?? 0;
	const input = numberOf(usage.input_tokens) ?? 0;
	const reasoningTokens = numberOf(asObject(usage.output_tokens_details)?.reasoning_tokens);
	const total = numberOf(usage.total_tokens);
	return {
		inputTokens: Math.max(0, input - cached),
		outputTokens: numberOf(usage.output_tokens) ?? 0,
		...total !== void 0 ? { totalTokens: total } : {},
		...cached > 0 ? { cacheReadTokens: cached } : {},
		...reasoningTokens !== void 0 ? { reasoningTokens } : {}
	};
}
/**
* Read one wire reasoning item down to what a replay sends back.
* @param item - the wire's `item` or one entry of `response.output`.
* @returns the item, or undefined when it carries no ciphertext or no summary.
*/
function reasoningItemOf(item) {
	const encryptedContent = stringOf(item.encrypted_content);
	const summary = summaryOf(item.summary);
	if (encryptedContent === void 0 || encryptedContent === "" || summary === void 0) return void 0;
	const id = stringOf(item.id);
	return {
		...id === void 0 ? {} : { id },
		summary,
		encryptedContent
	};
}
/**
* Build the envelope this stream stores for the next turn.
*
* One entry per emitted block, in the same order and at the same positions, so
* assembly can prune a block and its entry together. Only the reasoning block
* carries anything the next request needs.
* @param state - the finished assembly state.
* @param item - the reasoning item the wire returned this turn.
* @returns the versioned envelope.
*/
function replayOf(state, item) {
	const blocks = /* @__PURE__ */ new Map();
	if (state.text !== null) blocks.set(state.text.index, { type: "text" });
	if (state.reasoning !== null) blocks.set(state.reasoning.index, {
		type: "reasoning",
		...item
	});
	for (const block of state.toolBlocks.values()) blocks.set(block.index, { type: "tool-call" });
	const entries = [...blocks.entries()].sort(([left], [right]) => left - right);
	if (state.reasoning === null) entries.unshift([-1, {
		type: "reasoning",
		...item
	}]);
	return {
		response: {
			kind: REPLAY_KIND,
			version: REPLAY_VERSION
		},
		blocks: entries.map(([, block]) => block)
	};
}
/**
* The envelope a turn kept upstream stores for the next request.
*
* One entry per emitted block, in the same order and at the same positions as
* {@link replayOf} writes them, so assembly prunes this envelope in step with
* the blocks it describes. The entries carry no payload: everything the turn
* produced is on the site, and the id is the whole of what comes back.
* @param state - the finished assembly state.
* @param id - the upstream's id for the response it stored.
* @param checkpoint - the compaction checkpoint this turn's chain ended at,
* or null when the history held none.
* @returns the versioned envelope.
*/
function statefulReplayOf(state, id, checkpoint) {
	const blocks = /* @__PURE__ */ new Map();
	if (state.text !== null) blocks.set(state.text.index, { type: "text" });
	if (state.reasoning !== null) blocks.set(state.reasoning.index, { type: "reasoning" });
	for (const block of state.toolBlocks.values()) blocks.set(block.index, { type: "tool-call" });
	const entries = [...blocks.entries()].sort(([left], [right]) => left - right);
	return {
		response: {
			kind: REPLAY_KIND,
			version: STATEFUL_VERSION,
			id,
			...checkpoint === null ? {} : { checkpoint }
		},
		blocks: entries.map(([, block]) => block)
	};
}
/**
* Fold one responses event into the assembly state.
* @param payload - one SSE data payload.
* @param state - the live assembly state.
* @returns zero or more harness chunks.
*/
function* consume$1(payload, state) {
	const event = parseJsonObject(payload);
	if (event === void 0) return;
	const type = stringOf(event.type);
	switch (type) {
		case "response.output_item.added": {
			const item = asObject(event.item) ?? {};
			if (stringOf(item.type) !== "function_call") return;
			const key = stringOf(item.id) ?? `call_${state.toolBlocks.size}`;
			const block = {
				...open(state, "tool-call"),
				id: stringOf(item.call_id) ?? key,
				name: stringOf(item.name) ?? ""
			};
			state.toolBlocks.set(key, block);
			yield {
				type: "block-start",
				index: block.index,
				blockType: "tool-call"
			};
			return;
		}
		case "response.output_item.done": {
			const item = asObject(event.item) ?? {};
			if (stringOf(item.type) === "reasoning") {
				state.reasoningItem = reasoningItemOf(item) ?? state.reasoningItem;
				return;
			}
			if (stringOf(item.type) !== "function_call") return;
			const key = stringOf(item.id) ?? "";
			const block = state.toolBlocks.get(key);
			const args = stringOf(item.arguments);
			if (block === void 0 || args === void 0 || args === "" || block.body !== "") return;
			block.body = args;
			yield {
				type: "tool-call-delta",
				index: block.index,
				id: brandString(block.id),
				...block.name !== "" ? { name: block.name } : {},
				argumentsDelta: args
			};
			return;
		}
		case "response.output_text.delta": {
			const text = stringOf(event.delta) ?? "";
			if (text === "") return;
			if (state.text === null) {
				state.text = open(state, "text");
				yield {
					type: "block-start",
					index: state.text.index,
					blockType: "text"
				};
			}
			state.text.body += text;
			yield {
				type: "text-delta",
				index: state.text.index,
				text
			};
			return;
		}
		case "response.reasoning_summary_part.added": {
			const part = `${stringOf(event.item_id) ?? ""}:${numberOf(event.summary_index) ?? 0}`;
			if (state.summaryPart !== null && state.summaryPart !== part && state.reasoning !== null) {
				state.reasoning.body += "\n\n";
				yield {
					type: "reasoning-delta",
					index: state.reasoning.index,
					text: "\n\n"
				};
			}
			state.summaryPart = part;
			return;
		}
		case "response.reasoning_summary_text.delta":
		case "response.reasoning_text.delta": {
			const text = stringOf(event.delta) ?? "";
			if (text === "") return;
			if (state.reasoning === null) {
				state.reasoning = open(state, "reasoning");
				yield {
					type: "block-start",
					index: state.reasoning.index,
					blockType: "reasoning"
				};
			}
			state.reasoning.body += text;
			yield {
				type: "reasoning-delta",
				index: state.reasoning.index,
				text
			};
			return;
		}
		case "response.function_call_arguments.delta": {
			const block = state.toolBlocks.get(stringOf(event.item_id) ?? "");
			const delta = stringOf(event.delta) ?? "";
			if (block === void 0 || delta === "") return;
			block.body += delta;
			yield {
				type: "tool-call-delta",
				index: block.index,
				id: brandString(block.id),
				...block.name !== "" ? { name: block.name } : {},
				argumentsDelta: delta
			};
			return;
		}
		case "response.completed":
		case "response.incomplete": {
			const response = asObject(event.response) ?? {};
			const usage = usageOf(response.usage);
			if (usage !== void 0) state.usage = usage;
			if (state.reasoningItem === null) for (const raw of asArray(response.output)) {
				const item = asObject(raw);
				if (item === void 0 || stringOf(item.type) !== "reasoning") continue;
				state.reasoningItem = reasoningItemOf(item) ?? null;
				if (state.reasoningItem !== null) break;
			}
			const id = stringOf(response.id);
			if (id !== void 0 && id !== "") state.responseId = id;
			if (type === "response.incomplete") state.incomplete = true;
			const status = stringOf(response.status);
			if (status !== void 0) state.status = status;
			return;
		}
		case "response.failed":
		case "error": {
			const response = asObject(event.response);
			throw streamFailure(stringOf((asObject(event.error) ?? asObject(response?.error))?.message) ?? stringOf(response?.status) ?? "responses stream failed");
		}
		default: return;
	}
}
/**
* Fold one responses outcome into a harness finish reason.
*
* An incomplete response is reported as truncation even when a tool call was in
* flight: its arguments are partial, and the harness drops tool calls it cannot
* dispatch safely.
* @param state - the finished assembly state.
* @returns the finish reason.
*/
function finishOf$1(state) {
	if (state.incomplete || state.status === "incomplete") return { kind: "max-tokens" };
	if (state.toolBlocks.size > 0) return { kind: "tool-calls" };
	return { kind: "stop" };
}
/**
* Parse one streamed responses response into harness chunks.
* @param response - the streaming fetch response.
* @param signal - cancellation passthrough for the read loop.
* @param options - what the request asked the upstream for.
* @returns the chunk stream.
*/
async function* parseSse$1(response, signal, options = {}) {
	if (!response.ok || response.body === null) throw gatewayError(await response.text().catch(() => ""), response.status, response.headers);
	const state = {
		text: null,
		reasoning: null,
		reasoningItem: null,
		summaryPart: null,
		toolBlocks: /* @__PURE__ */ new Map(),
		nextIndex: 0,
		usage: null,
		responseId: null,
		status: null,
		incomplete: false
	};
	for await (const payload of sseData(response, signal)) yield* consume$1(payload, state);
	if (state.text !== null) yield {
		type: "block-end",
		index: state.text.index,
		block: {
			type: "text",
			text: state.text.body
		}
	};
	if (state.reasoning !== null) yield {
		type: "block-end",
		index: state.reasoning.index,
		block: {
			type: "reasoning",
			text: state.reasoning.body
		}
	};
	for (const block of state.toolBlocks.values()) yield {
		type: "block-end",
		index: block.index,
		block: {
			type: "tool-call",
			id: brandString(block.id),
			name: block.name,
			arguments: block.body
		}
	};
	if (state.usage !== null) yield {
		type: "usage",
		usage: state.usage
	};
	const reason = finishOf$1(state);
	const replay = options.stateful === true ? state.responseId === null ? void 0 : statefulReplayOf(state, state.responseId, checkpointOf(options.messages ?? [])) : state.reasoningItem === null ? void 0 : replayOf(state, state.reasoningItem);
	yield replay === void 0 ? {
		type: "finish",
		reason
	} : {
		type: "finish",
		reason,
		replayState: replay
	};
}
//#endregion
//#region src/host/openai-wire.ts
/**
* Minimal OpenAI chat-completions wire for the NearToken adapter: request
* serialization from the harness message vocabulary and SSE response parsing
* into `StreamChunk`s. Text, images, and tool calls round-trip; files do not
* (a file block contributes no wire member).
*/
/**
* Flatten one message's text blocks; non-text blocks contribute nothing here.
* @param content - the message's content blocks.
* @returns the joined plain text.
*/
function textOf(content) {
	let text = "";
	for (const block of content) if (typeof block === "object" && block !== null && block.type === "text") text += block.text;
	return text;
}
/**
* The reasoning one assistant turn carries back onto the wire.
*
* Reasoning models behind this gateway are recorded in the request history:
* an assistant message that already answered keeps its thinking blocks as
* `reasoning` content, and the harness stores the message's producer identity
* in `source`. A chat-completions model replays that history by re-sending
* the reasoning text as `reasoning_content`; a model that never sees its own
* past thinking stops thinking from the second tool round on. The gate keeps
* this to a message this same provider/model pair produced — another model's
* reasoning would be sent in that model's shape, which is worse than none.
* @param message - one conversation message.
* @param gate - the provider route and model this request asks for.
* @returns the reasoning text to send, or undefined when the turn has none.
*/
function reasoningOf$1(message, gate) {
	const source = message.source;
	if (source?.kind !== "model" || source.provider !== gate.provider) return void 0;
	if (source.model === void 0 || decodeRoute(source.model).model !== gate.model) return void 0;
	let text = "";
	for (const block of message.content) if (typeof block === "object" && block !== null && block.type === "reasoning") text += block.text ?? "";
	return text === "" ? void 0 : text;
}
/**
* Serialize one fully-assembled request into an OpenAI chat-completions body.
* @param options - the harness request.
* @param model - the real model id the provider should route to.
* @returns the ready-to-JSON body object.
*/
function serializeRequest(options, model, images = /* @__PURE__ */ new Map()) {
	const gate = {
		provider: options.provider,
		model
	};
	const messages = [];
	if (options.system !== void 0 && options.system.length > 0) messages.push({
		role: "system",
		content: options.system
	});
	const pending = [];
	for (const message of options.messages) {
		if (pending.length > 0 && message.role !== "tool") {
			messages.push(toolImagesTurn(pending));
			pending.length = 0;
		}
		if (message.role === "tool") pending.push(...imagesIn(message.content, images));
		const wire = serializeMessage(message, gate, images);
		if (wire !== void 0) messages.push(wire);
	}
	if (pending.length > 0) messages.push(toolImagesTurn(pending));
	const body = {
		model,
		messages,
		stream: true,
		stream_options: { include_usage: true }
	};
	const affinityKey = sessionKeyOf(options);
	if (affinityKey !== void 0) body.prompt_cache_key = affinityKey;
	if (options.tools !== void 0 && options.tools.length > 0) body.tools = options.tools.map((tool) => ({
		type: "function",
		function: {
			name: tool.name,
			description: tool.description,
			parameters: tool.parameters
		}
	}));
	if (options.temperature !== void 0) body.temperature = options.temperature;
	if (options.maxTokens !== void 0) body.max_tokens = options.maxTokens;
	if (options.stop !== void 0 && options.stop.length > 0) body.stop = options.stop;
	if (options.reasoningEffort !== void 0) body.reasoning_effort = options.reasoningEffort;
	return body;
}
/**
* Build one user turn's content: plain text when it carries only text, a part
* list once a picture has to ride along.
* @param content - the message's content blocks.
* @param images - the request's inlined images.
* @returns the wire content member.
*/
function userContentOf(content, images) {
	const text = textOf(content);
	const parts = [];
	if (text !== "") parts.push({
		type: "text",
		text
	});
	for (const block of content) {
		const image = imageOf(block, images);
		if (image !== void 0) parts.push({
			type: "image_url",
			image_url: { url: dataUrlOf(image) }
		});
	}
	return parts.some((part) => part.type === "image_url") ? parts : text;
}
/**
* Build the user turn carrying the pictures a run of tool results returned.
*
* This wire has no place for bytes inside a tool message, so the pictures follow
* as input the model reads the same way it reads a pasted screenshot.
* Audio follows as the chat-completions `input_audio` object (base64 plus format),
* with the same bytes once more as the Responses-style `audio_url` data URL: the
* site's chat-via-responses route reads the former, a Responses upstream behind a
* pass-through channel reads the latter, and each ignores the other.
* @param pictures - the run's pictures, in tool-result order.
* @returns one user message naming them and holding their bytes.
*/
function toolImagesTurn(pictures) {
	return {
		role: "user",
		content: [{
			type: "text",
			text: "The tool results above included these media:"
		}, ...pictures.map((image) => isAudio(image) ? {
			type: "input_audio",
			input_audio: {
				data: image.data,
				format: audioFormatOf(image.mediaType)
			},
			audio_url: dataUrlOf(image)
		} : {
			type: "image_url",
			image_url: { url: dataUrlOf(image) }
		})]
	};
}
/**
* Map one harness message onto its OpenAI wire form.
* @param message - one conversation or user-input message.
* @param images - the request's inlined images.
* @returns the wire message, or undefined for a message with nothing to send.
*/
function serializeMessage(message, gate, images) {
	const content = message.content;
	switch (message.role) {
		case "system":
		case "developer": {
			const text = textOf(content);
			return text === "" ? void 0 : {
				role: "system",
				content: text
			};
		}
		case "user": return {
			role: "user",
			content: userContentOf(content, images)
		};
		case "assistant": {
			const toolCalls = content.filter((block) => typeof block === "object" && block !== null && block.type === "tool-call").map((block) => ({
				type: "function",
				id: wireCallId(String(block.id)),
				function: {
					name: block.name,
					arguments: block.arguments
				}
			}));
			const text = textOf(content);
			const wire = {
				role: "assistant",
				content: text === "" && toolCalls.length > 0 ? null : text
			};
			const reasoning = reasoningOf$1(message, gate);
			if (reasoning !== void 0) wire.reasoning_content = reasoning;
			if (toolCalls.length > 0) wire.tool_calls = toolCalls;
			return wire;
		}
		case "tool": return {
			role: "tool",
			tool_call_id: wireCallId(String(message.toolCallId)),
			content: textOf(content)
		};
		default: return;
	}
}
/**
* Fold one chat-completions chunk into the assembly state.
*
* The gateway sends `"usage": null` on every content frame and the real numbers
* only on the last one, so the field must be read as `unknown` and discarded
* when it is not an object.
* @param payload - one SSE data payload.
* @param state - the live assembly state.
* @returns zero or more stream chunks in wire order.
*/
function* consume(payload, state) {
	const chunk = parseJsonObject(payload);
	if (chunk === void 0) return;
	const usage = asObject(chunk.usage);
	if (usage !== void 0) {
		const cached = numberOf(asObject(usage.prompt_tokens_details)?.cached_tokens) ?? 0;
		const prompt = numberOf(usage.prompt_tokens) ?? 0;
		const reasoningTokens = numberOf(asObject(usage.completion_tokens_details)?.reasoning_tokens);
		const total = numberOf(usage.total_tokens);
		state.usage = {
			inputTokens: Math.max(0, prompt - cached),
			outputTokens: numberOf(usage.completion_tokens) ?? 0,
			...total !== void 0 ? { totalTokens: total } : {},
			...cached > 0 ? { cacheReadTokens: cached } : {},
			...reasoningTokens !== void 0 ? { reasoningTokens } : {}
		};
	}
	const choice = asObject(asArrayFirst(chunk.choices));
	if (choice === void 0) return;
	const delta = asObject(choice.delta) ?? {};
	const content = stringOf(delta.content);
	if (content !== void 0 && content.length > 0) {
		if (state.textIndex === null) {
			state.textIndex = 0;
			yield {
				type: "block-start",
				index: 0,
				blockType: "text"
			};
		}
		state.text += content;
		yield {
			type: "text-delta",
			index: 0,
			text: content
		};
	}
	const reasoning = stringOf(delta.reasoning_content) ?? stringOf(delta.reasoning);
	if (reasoning !== void 0 && reasoning.length > 0) {
		if (state.reasoningIndex === null) {
			state.reasoningIndex = 1;
			yield {
				type: "block-start",
				index: 1,
				blockType: "reasoning"
			};
		}
		state.reasoning += reasoning;
		yield {
			type: "reasoning-delta",
			index: 1,
			text: reasoning
		};
	}
	for (const candidate of asArray(delta.tool_calls)) {
		const call = asObject(candidate);
		if (call === void 0) continue;
		const fn = asObject(call.function);
		const slot = numberOf(call.index) ?? 0;
		let block = state.toolBlocks.get(slot);
		if (block === void 0) {
			block = {
				index: state.toolBase + slot,
				id: "",
				name: "",
				arguments: ""
			};
			state.toolBlocks.set(slot, block);
			yield {
				type: "block-start",
				index: block.index,
				blockType: "tool-call"
			};
		}
		const id = stringOf(call.id);
		if (id !== void 0 && block.id === "") block.id = id;
		const name = stringOf(fn?.name);
		if (name !== void 0 && name !== "" && block.name === "") block.name = name;
		const argument = stringOf(fn?.arguments);
		if (argument !== void 0 && argument.length > 0) {
			block.arguments += argument;
			yield {
				type: "tool-call-delta",
				index: block.index,
				id: brandString(block.id),
				...block.name !== "" ? { name: block.name } : {},
				argumentsDelta: argument
			};
		}
	}
	const finish = stringOf(choice.finish_reason);
	if (finish !== void 0 && finish.length > 0) state.finish = finish;
}
/**
* First entry of a decoded array, as an object.
* @param value - any decoded JSON value.
* @returns the first object, or undefined when there is none.
*/
function asArrayFirst(value) {
	return Array.isArray(value) ? value[0] : void 0;
}
/**
* Parse one streamed OpenAI chat-completions response into harness chunks.
* @param response - the streaming fetch response.
* @param signal - cancellation passthrough for the read loop.
* @returns the chunk stream: block-start/delta as they arrive, then
* block-end/usage/finish once the stream completes.
*/
async function* parseSse(response, signal) {
	if (!response.ok || response.body === null) throw gatewayError(await response.text().catch(() => ""), response.status, response.headers);
	const state = {
		textIndex: null,
		text: "",
		reasoningIndex: null,
		reasoning: "",
		toolBase: 2,
		toolBlocks: /* @__PURE__ */ new Map(),
		usage: null,
		finish: null
	};
	for await (const payload of sseData(response, signal)) yield* consume(payload, state);
	if (state.textIndex !== null) yield {
		type: "block-end",
		index: state.textIndex,
		block: {
			type: "text",
			text: state.text
		}
	};
	if (state.reasoningIndex !== null) yield {
		type: "block-end",
		index: state.reasoningIndex,
		block: {
			type: "reasoning",
			text: state.reasoning
		}
	};
	for (const block of state.toolBlocks.values()) yield {
		type: "block-end",
		index: block.index,
		block: {
			type: "tool-call",
			id: brandString(block.id),
			name: block.name,
			arguments: block.arguments
		}
	};
	if (state.usage !== null) yield {
		type: "usage",
		usage: state.usage
	};
	yield {
		type: "finish",
		reason: finishOf(state.finish)
	};
}
/**
* @param reason - the provider's finish_reason, when it sent one.
* @returns the harness finish reason.
*/
function finishOf(reason) {
	switch (reason) {
		case "tool_calls": return { kind: "tool-calls" };
		case "length": return { kind: "max-tokens" };
		default: return { kind: "stop" };
	}
}
//#endregion
//#region src/host/protocol-router.ts
/**
* The group reference header, present only when the site published one.
* @param groupRef - the site's own ASCII reference for the group, if any.
* @returns the header pair, or an empty object.
*/
function groupHeader(groupRef) {
	return groupRef === void 0 ? {} : { "x-neartoken-group": groupRef };
}
const CHAT = {
	protocol: "chat",
	url: (baseURL) => `${baseURL}/v1/chat/completions`,
	headers: (key, groupRef, sessionId) => ({
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
		...groupHeader(groupRef),
		...clientHeaders(sessionId)
	}),
	serialize: serializeRequest,
	parse: parseSse
};
const ANTHROPIC = {
	protocol: "anthropic",
	url: (baseURL) => `${baseURL}/v1/messages`,
	headers: (key, groupRef, sessionId) => ({
		"x-api-key": key,
		authorization: `Bearer ${key}`,
		"anthropic-version": "2023-06-01",
		"content-type": "application/json",
		...groupHeader(groupRef),
		...clientHeaders(sessionId)
	}),
	serialize: serializeRequest$3,
	parse: parseSse$3
};
/**
* Encode one model id as a URL path segment sequence.
*
* A catalog id may carry a `vendor/` prefix, which is part of the route the
* gateway matches on; percent-encoding the separators would fold the whole id
* into a single segment and miss it.
* @param model - the bare model id.
* @returns the path-safe form, separators preserved.
*/
function modelPath(model) {
	return model.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}
const GENAI = {
	protocol: "genai",
	url: (baseURL, model) => `${baseURL}/v1beta/models/${modelPath(model)}:streamGenerateContent?alt=sse`,
	headers: (key, groupRef, sessionId) => ({
		"x-goog-api-key": key,
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
		...groupHeader(groupRef),
		...clientHeaders(sessionId)
	}),
	serialize: serializeRequest$2,
	parse: parseSse$2
};
const RESPONSES = {
	protocol: "responses",
	url: (baseURL) => `${baseURL}/v1/responses`,
	headers: (key, groupRef, sessionId) => ({
		authorization: `Bearer ${key}`,
		"content-type": "application/json",
		...groupHeader(groupRef),
		...clientHeaders(sessionId)
	}),
	serialize: serializeRequest$1,
	parse: (response, signal) => parseSse$1(response, signal)
};
/**
* The Responses wire with the turn held upstream.
*
* It shares the stateless wire's endpoint, headers, and event vocabulary; only
* the body and the replay state it records differ, which is what makes a
* refused stateful turn able to fall back to {@link RESPONSES_STATELESS}.
*/
const RESPONSES_STATEFUL = {
	protocol: "responses",
	url: RESPONSES.url,
	headers: RESPONSES.headers,
	serialize: serializeStatefulRequest,
	parse: (response, signal, messages) => parseSse$1(response, signal, {
		stateful: true,
		messages
	})
};
/**
* The stateless Responses wire: the whole history on every request.
*
* A stateful turn the upstream refuses is retried through this one, and a
* route that declared no stateful support uses it from the start.
*/
const RESPONSES_STATELESS = RESPONSES;
/** Family prefixes that do not speak chat completions. */
const ANTHROPIC_PREFIXES = ["claude", "anthropic"];
/** Gemini's own family name and its proxied alias. */
const GENAI_PREFIXES = [
	"gemini",
	"gemma",
	"google/"
];
/** GPT answers the Responses API; the o-series reasoning models do too. */
const RESPONSES_PREFIXES = [
	"gpt",
	"chatgpt",
	"codex",
	"o1",
	"o3",
	"o4"
];
/** A vendor prefix in front of the family, as some routes publish it. */
const VENDOR_PREFIX = /^(?:[a-z0-9-]+\/)+/;
/** The wire each declared style names. */
const DECLARED_WIRES = {
	chat: CHAT,
	anthropic: ANTHROPIC,
	genai: GENAI,
	responses: RESPONSES
};
/**
* Pick the wire a bare model name speaks, by its family.
* @param model - the real model id, without its `group::` prefix.
* @returns the wire of that family; chat completions when nothing matches.
*/
function wireByName(model) {
	const name = model.trim().toLowerCase().replace(VENDOR_PREFIX, "");
	if (ANTHROPIC_PREFIXES.some((prefix) => name.startsWith(prefix))) return ANTHROPIC;
	if (GENAI_PREFIXES.some((prefix) => name.startsWith(prefix))) return GENAI;
	if (RESPONSES_PREFIXES.some((prefix) => name.startsWith(prefix))) return RESPONSES;
	return CHAT;
}
/**
* Pick the wire a bare model name speaks.
*
* What the site declares for the route wins: a model it forwards to the
* Responses API is asked there whatever its name says, and the reverse holds
* for a GPT-named model it forwards to chat completions.
*
* Holding the turn is a separate declaration, and it applies to whichever wire
* the route resolves to: an operator who only ticked `responses_stateful` gets
* the stateful wire on a model whose name already resolves to Responses, and a
* route that resolves to any other wire is unaffected by the flag.
* @param model - the real model id, without its `group::` prefix.
* @param declared - what the site published for this route, when it published anything.
* @returns the wire to dispatch through; chat completions when nothing decides.
*/
function wireFor(model, declared) {
	const base = declared?.apiStyle === void 0 ? wireByName(model) : DECLARED_WIRES[declared.apiStyle];
	if (base.protocol !== "responses" || declared?.statefulResponses !== true) return base;
	return RESPONSES_STATEFUL;
}
//#endregion
//#region src/host/usage-tap.ts
const MARKER = ": neartoken-usage ";
function finite(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/**
* Parse the JSON payload of one echo.
* @param json - the text after the marker.
* @returns the usage, or `undefined` when the payload is not a usable receipt.
*/
function parseUsageEcho(json) {
	let value;
	try {
		value = JSON.parse(json);
	} catch {
		return;
	}
	if (typeof value !== "object" || value === null) return void 0;
	const data = value;
	const quota = finite(data.quota);
	if (quota === void 0) return void 0;
	const groupRatio = finite(data.group_ratio);
	const frtMs = finite(data.frt_ms);
	const completionTokens = finite(data.completion_tokens);
	const useTime = finite(data.use_time);
	const remaining = finite(data.total_available);
	return {
		quota,
		...typeof data.request_id === "string" && data.request_id !== "" ? { requestId: data.request_id } : {},
		...typeof data.group === "string" && data.group !== "" ? { group: data.group } : {},
		...groupRatio !== void 0 && groupRatio > 0 ? { groupRatio } : {},
		...frtMs !== void 0 && frtMs > 0 ? { frtMs } : {},
		...completionTokens !== void 0 && completionTokens > 0 ? { completionTokens } : {},
		...useTime !== void 0 && useTime > 0 ? { useTime } : {},
		...remaining !== void 0 ? { remaining } : {}
	};
}
/**
* Wrap an event-stream response so the usage echo reaches `onUsage` and nothing
* else changes.
* @param response - the gateway's answer.
* @param onUsage - called once per echo found, as the stream is read.
* @returns the same response for any other content type, else one whose body
*   no longer carries the echo.
*/
function tapUsage(response, onUsage) {
	const type = response.headers.get("content-type") ?? "";
	if (response.body === null || !type.startsWith("text/event-stream")) return response;
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	let held = "";
	const consume = (text) => {
		const all = held + text;
		const cut = all.lastIndexOf("\n") + 1;
		const complete = all.slice(0, cut);
		const tail = all.slice(cut);
		held = tail.startsWith(":") ? tail : "";
		const out = held === "" ? tail : "";
		if (complete === "") return out;
		const kept = [];
		for (const line of complete.split("\n")) kept.push(line);
		kept.pop();
		const passed = [];
		for (const line of kept) {
			const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
			if (bare.startsWith(MARKER)) {
				const usage = parseUsageEcho(bare.slice(18));
				if (usage !== void 0) {
					onUsage(usage);
					continue;
				}
			}
			passed.push(line);
		}
		return passed.map((line) => `${line}\n`).join("") + out;
	};
	const transform = new TransformStream({
		transform(chunk, controller) {
			const text = consume(decoder.decode(chunk, { stream: true }));
			if (text !== "") controller.enqueue(encoder.encode(text));
		},
		flush(controller) {
			const rest = consume(decoder.decode()) + held;
			held = "";
			if (rest !== "") controller.enqueue(encoder.encode(rest));
		}
	});
	return new Response(response.body.pipeThrough(transform), {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers
	});
}
//#endregion
//#region src/host/whitelist.ts
/** Longest model name a save may carry, in characters. */
const MAX_MODEL_NAME = 200;
/** Most model names one save may carry. */
const MAX_MODELS = 2e3;
/** The ratio caption the catalog stores in a route's description (`分组倍率 0.4x`). */
const RATIO_PATTERN = /([0-9]+(?:\.[0-9]+)?)x/;
/** The modality names a meta override may state. */
const MODALITIES = [
	"text",
	"image",
	"audio"
];
/**
* Keep only the routes whose model the user left visible.
* @param routes - the full catalog.
* @param enabled - the stored whitelist; empty keeps every route.
* @returns the routes the provider advertises.
*/
function selectedRoutes(routes, enabled) {
	if (enabled.length === 0) return routes;
	const allowed = new Set(enabled);
	return routes.filter((route) => allowed.has(route.model));
}
/**
* Fold the catalog's per-group routes into one entry per model.
* @param routes - the full catalog, in endpoint order.
* @returns one entry per model name, in first-seen order.
*/
function summarizeModels(routes) {
	const byModel = /* @__PURE__ */ new Map();
	const declared = /* @__PURE__ */ new Map();
	for (const route of routes) {
		const ratio = RATIO_PATTERN.exec(route.description)?.[1];
		const groups = byModel.get(route.model);
		const entry = ratio === void 0 ? { group: route.group } : {
			group: route.group,
			ratio: `${ratio}x`
		};
		if (groups === void 0) byModel.set(route.model, [entry]);
		else groups.push(entry);
		const facts = declared.get(route.model) ?? {};
		declared.set(route.model, {
			...facts,
			...facts.contextWindow === void 0 && route.contextWindow !== void 0 ? { contextWindow: route.contextWindow } : {},
			...facts.maxTokens === void 0 && route.maxTokens !== void 0 ? { maxTokens: route.maxTokens } : {},
			...facts.input === void 0 && route.input !== void 0 && route.input.length > 0 ? { input: route.input } : {}
		});
	}
	return [...byModel].map(([model, groups]) => {
		const cheapest = groups.reduce((low, group) => {
			if (group.ratio === void 0) return low;
			const value = Number.parseFloat(group.ratio);
			if (!Number.isFinite(value)) return low;
			return low === void 0 || value < low ? value : low;
		}, void 0);
		const facts = declared.get(model) ?? {};
		return {
			model,
			groups,
			...cheapest === void 0 ? {} : { minRatio: cheapest },
			...facts.contextWindow === void 0 ? {} : { contextWindow: facts.contextWindow },
			...facts.maxTokens === void 0 ? {} : { maxTokens: facts.maxTokens },
			...facts.input === void 0 ? {} : { input: facts.input }
		};
	});
}
/**
* Validate one `POST /neartoken/models` body's model list.
* @param value - the raw `enabled` member.
* @returns the trimmed, de-duplicated names in order, or undefined when the
* value is not a list of short non-empty strings.
*/
function parseEnabled(value) {
	if (!Array.isArray(value) || value.length > MAX_MODELS) return void 0;
	const names = [];
	const seen = /* @__PURE__ */ new Set();
	for (const entry of value) {
		if (typeof entry !== "string") return void 0;
		const name = entry.trim();
		if (name.length === 0 || name.length > MAX_MODEL_NAME) return void 0;
		if (seen.has(name)) continue;
		seen.add(name);
		names.push(name);
	}
	return names;
}
/**
* Validate one `POST /neartoken/models` body's meta overrides.
*
* A model whose value carries no member is dropped: an empty entry would read
* as an override while overriding nothing, and the page's "clear this model's
* override" action is exactly a value that ends up empty.
* @param value - the raw `meta` member.
* @returns the cleaned overrides keyed by model name, or undefined when the
* value is not an object of well-formed per-model facts.
*/
function parseMeta(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const entries = Object.entries(value);
	if (entries.length > MAX_MODELS) return void 0;
	const meta = {};
	for (const [model, raw] of entries) {
		const name = model.trim();
		if (name.length === 0 || name.length > MAX_MODEL_NAME) return void 0;
		if (typeof raw !== "object" || raw === null) return void 0;
		const facts = {};
		for (const [key, member] of Object.entries(raw)) {
			if (key === "contextWindow" || key === "maxTokens") {
				if (typeof member !== "number" || !Number.isSafeInteger(member) || member <= 0) return void 0;
				facts[key] = member;
				continue;
			}
			if (key !== "input") return void 0;
			if (!Array.isArray(member) || member.length === 0) return void 0;
			const modalities = [];
			for (const item of member) {
				const modality = MODALITIES.find((name) => name === item);
				if (modality === void 0) return void 0;
				if (!modalities.includes(modality)) modalities.push(modality);
			}
			facts[key] = modalities;
		}
		if (Object.keys(facts).length > 0) meta[name] = facts;
	}
	return meta;
}
/** The whitelist's read and write faces, mounted on the settings routes. */
var NearTokenWhitelist = class {
	deps;
	/**
	* @param deps - the stored list, the catalog, and the profile entry a save writes.
	*/
	constructor(deps) {
		this.deps = deps;
	}
	/**
	* Read the catalog, the stored whitelist, and the stored meta overrides.
	* @returns every model the site offers, plus the list and meta the user kept.
	*/
	async state() {
		const routes = await this.deps.routes();
		const models = summarizeModels(routes.filter((route) => isChatOffering(route.model, route.endpoints)));
		const selectable = new Set(models.map((entry) => entry.model));
		const embeddings = summarizeModels(routes.filter(({ model, endpoints }) => !selectable.has(model) && (endpoints?.includes("embeddings") || endpoints?.includes("embedding") || /embedding/i.test(model)))).map(({ model, contextWindow, maxTokens, input }) => ({
			model,
			contextWindow,
			maxTokens,
			input
		}));
		return {
			models,
			...embeddings.length ? { embeddings } : {},
			enabled: [...this.deps.enabled()],
			meta: { ...this.deps.meta() }
		};
	}
	/**
	* Persist one whitelist, and the meta overrides when the save names them.
	* @param enabled - model names to keep visible; empty restores every model.
	* @param meta - the complete meta overrides; absent keeps the stored ones.
	* @returns resolution after the profile write and its live application.
	* @throws {Error} when the composition has no settings service, so nothing
	* could persist the list.
	*/
	async save(enabled, meta) {
		const settings = this.deps.settings();
		if (settings === void 0) throw new Error("neartoken: the model whitelist needs the settings service");
		await settings.update(this.deps.entryId, {
			enabledModels: [...enabled],
			...meta === void 0 ? {} : { modelMeta: meta }
		});
	}
};
//#endregion
//#region src/host/adapter.ts
/**
* The NearToken LLM adapter: one provider route for NearToken,
* whose model catalog is the (group, model) expansion of the pricing endpoint.
*
* Catalog model ids are `"<group>::<model>"`; the adapter decodes them at
* dispatch and sends the bare model name in the request body.
*
* The group itself travels in the `x-neartoken-group` request header as
* NearToken's own ASCII reference (`"#7"`), never as the group name: a name is
* display text, and its non-latin1 characters are not a legal HTTP header
* value.
*
* The wire is chosen per model (see `protocol-router.ts`): Claude goes to the
* messages API, Gemini to generateContent, GPT to the Responses API, and the
* rest of the catalog stays on chat completions.
*/
/**
* Post one encoded body and report a transport failure as one.
* @param post - the request to send.
* @returns the streaming response, whatever its status.
*/
async function send(post) {
	try {
		return await postJson(fetch, post.url, {
			headers: post.headers,
			json: post.payload,
			signal: post.signal
		});
	} catch (error) {
		if (post.signal?.aborted) throw error;
		throw transportFailure(error);
	}
}
/** Display name of the single provider route this adapter owns. */
const NEARTOKEN_PROVIDER_NAME = "NearToken";
/**
* The configured or declared modalities as the harness vocabulary.
* @param sources - the site's statement and the operator's configuration.
* @returns only the modalities this harness version understands.
*/
function modalitiesOf(sources) {
	return inputModalitiesOf(sources).filter((modality) => modality === "text" || modality === "image" || modality === "audio");
}
/**
* The reasoning offering for one model, or nothing.
*
* Configured levels win; otherwise they are the ones the site declares. A model
* neither source describes is advertised without any, rather than with levels it
* may not have.
* @param sources - the site's statement and the operator's configuration.
* @returns the reasoning metadata, or undefined for a model without levels.
*/
function reasoningOf(sources) {
	const levels = reasoningLevels(sources);
	if (levels === void 0) return void 0;
	return {
		efforts: levels.map((level) => ({
			id: brandString(level),
			name: effortLabel(level)
		})),
		defaultEffort: brandString(defaultReasoningLevel(levels))
	};
}
/** The NearToken provider adapter. */
var NearTokenAdapter = class extends LlmAdapter {
	deps;
	/**
	* @param deps - routing, credential, and endpoint facts from the host entry.
	*/
	constructor(deps) {
		super();
		this.deps = deps;
	}
	/**
	* @param provider - the route this adapter registered (`neartoken`).
	* @returns detached display metadata.
	*/
	providerInfo(provider) {
		return {
			id: provider,
			name: NEARTOKEN_PROVIDER_NAME
		};
	}
	/**
	* Advertise the visible (group, model) routes as the provider catalog.
	*
	* The name is the picker's capitalized spelling plus the provider suffix,
	* and the order is model-major: every group's take on one model sits together,
	* which is how a human picks one.
	* @param provider - the route this adapter registered.
	* @returns one model entry per advertised model, sorted by model then group.
	*/
	async listModels(provider) {
		const routes = selectedRoutes(await this.deps.routes(), this.deps.enabled());
		const byRouteId = new Map(routes.map((route) => [route.id, route]));
		return foldRoutes(routes).flatMap((row) => {
			const variant = row.variants[0];
			const route = variant === void 0 ? void 0 : byRouteId.get(variant.routeId);
			if (variant === void 0 || route === void 0) return [];
			const caption = [groupLabel(variant.group), groupRatioLabel(variant.ratio)].filter((part) => part !== void 0);
			const override = this.deps.modelOverride(row.model);
			return [{
				provider,
				id: row.model,
				name: `${displayModelName(row.model)} @ ${NEARTOKEN_PROVIDER_NAME}`,
				...caption.length === 0 ? {} : { description: caption.join(" · ") },
				inputModalities: modalitiesOf({
					...route.input === void 0 ? {} : { reported: route.input },
					...override?.input === void 0 ? {} : { declared: override.input }
				})
			}];
		});
	}
	/**
	* Resolve one exact route's metadata from the same generation as dispatch.
	* @param provider - the route this adapter registered.
	* @param model - the catalog id passed to `GenerateOptions.model`.
	* @returns route identity plus the model's capacity and reasoning levels.
	*/
	async resolveModel(provider, model) {
		const routes = selectedRoutes(await this.deps.routes(), this.deps.enabled());
		const { model: bare, group: inline } = decodeRoute(model);
		const offerings = routes.filter((entry) => entry.model === bare);
		const route = (inline === void 0 ? void 0 : offerings.find((entry) => entry.group === inline)) ?? offerings[0];
		const override = this.deps.modelOverride(bare);
		const reasoning = reasoningOf({
			...route?.reasoning === void 0 ? {} : { reported: route.reasoning },
			...override?.reasoning === void 0 ? {} : { declared: override.reasoning }
		});
		const contextWindow = contextWindowOf({
			...override?.contextWindow === void 0 ? {} : { override: override.contextWindow },
			...route?.contextWindow === void 0 ? {} : { reported: route.contextWindow },
			fallback: this.deps.defaultContextWindow()
		});
		const maxTokens = maxTokensOf(route?.maxTokens, override?.maxTokens);
		const facts = {
			context: { contextWindow },
			inputModalities: modalitiesOf({
				...route?.input === void 0 ? {} : { reported: route.input },
				...override?.input === void 0 ? {} : { declared: override.input }
			}),
			...maxTokens === void 0 ? {} : { defaultMaxTokens: maxTokens },
			...reasoning === void 0 ? {} : { reasoning }
		};
		if (route === void 0) return {
			provider,
			id: model,
			name: bare,
			...facts
		};
		return {
			provider,
			id: model,
			name: bare,
			description: modelDescription(route),
			...facts
		};
	}
	/**
	* Stream one model call through the wire its model speaks: Claude's messages
	* API, Gemini's generateContent, the Responses API for GPT, and chat
	* completions for everything else.
	* @param options - the fully-assembled request; the abort signal is honored.
	* @returns the parsed chunk stream.
	*/
	async *stream(options) {
		const key = await this.deps.apiKey();
		const { model, group: inlineGroup } = decodeRoute(options.model);
		const routes = await this.deps.routes();
		const sessionId = sessionKeyOf(options);
		const lineage = sessionLineageOf(sessionId, this.deps.parentSession);
		const preferences = this.deps.groups?.();
		await preferences?.ensureLoaded();
		const choice = inlineGroup === void 0 ? resolveLineageChoice(lineage, (id) => preferences?.peekChoice(id)) : { value: inlineGroup };
		const tierStore = this.deps.serviceTiers?.();
		await tierStore?.ensureLoaded();
		const storedTier = resolveLineageChoice(lineage, (id) => tierStore?.peek(id));
		const tierFields = isGptModel(model) && isServiceTier(storedTier) ? serviceTierFields(storedTier) : {};
		const preferredRef = inlineGroup === void 0 ? this.deps.preferredGroups?.()?.[model] : void 0;
		const route = resolvePreferredOffering(routes.filter((entry) => entry.model === model), choice, preferredRef)?.route;
		const groupRef = route?.groupRef;
		const wire = wireFor(model, route);
		const images = await inlineImages(this.deps.attachments(), options.messages, options.signal, this.deps.imagePolicy());
		const privacy = this.deps.privacy();
		const active = privacy?.enabled() === true ? privacy : void 0;
		if (active !== void 0) await active.ready();
		const body = {
			...active === void 0 ? wire.serialize(options, model, images) : active.maskBody(wire.serialize(options, model, images), sessionId).body,
			...tierFields
		};
		const serialized = JSON.stringify(body);
		const payload = this.deps.antiDegrade() && isGemini4(model) ? translateGuidance(serialized) : serialized;
		let attempt = wire;
		let response = await send({
			url: wire.url(this.deps.baseURL(), model),
			headers: {
				...attributionHeaders(),
				...wire.headers(key, groupRef, sessionId)
			},
			payload,
			signal: options.signal
		});
		if (!response.ok && body.previous_response_id !== void 0) {
			await response.body?.cancel().catch(() => {});
			attempt = RESPONSES_STATELESS;
			response = await send({
				url: attempt.url(this.deps.baseURL(), model),
				headers: {
					...attributionHeaders(),
					...attempt.headers(key, groupRef, sessionId)
				},
				payload: JSON.stringify({
					...active === void 0 ? attempt.serialize(options, model, images) : active.maskBody(attempt.serialize(options, model, images), sessionId).body,
					...tierFields
				}),
				signal: options.signal
			});
		}
		const billing = this.deps.billing?.();
		let settle;
		if (response.ok && sessionId !== void 0 && billing !== void 0) settle = await billing.received(sessionId, model, response.headers, key);
		const answer = settle !== void 0 ? tapUsage(response, settle.usage) : response;
		try {
			const chunks = attempt.parse(answer, options.signal, options.messages);
			yield* active === void 0 ? chunks : active.restore(chunks);
		} catch (error) {
			if (error instanceof LlmError || options.signal?.aborted === true) throw error;
			throw transportFailure(error);
		} finally {
			settle?.();
		}
	}
};
//#endregion
//#region src/host/pricing.ts
/**
* The NearToken pricing directory: one shared load of the site's catalog,
* expanded into per-(group, model) catalog routes.
*
* The payload comes from `/api/dsh/device/pricing` while a key is stored, which
* resolves the catalog for that account — a group published to it by name, and an
* internal group when the account administers the site, are published nowhere
* else — and from the public `/api/pricing` otherwise. Both answer everything
* the catalog dimension needs: the model list, each model's `enable_groups`, the `group_ratio`
* multiplier table, the `group_refs` routing references, the declared
* `supported_endpoint_types`, the `context_window` / `max_tokens` /
* `input_modalities` / `reasoning_levels` facts, plus the per-group
* `client_endpoints` overrides of those last two wire facts. Group names carry
* their own badge
* prefix convention (`[低价][反重力] Claude`), which the browser half parses for
* display; here they stay opaque strings.
*
* @module
*/
/**
* The reference grammar the dispatch header accepts: `#` and the site's own
* numeric id. A value outside it is not a reference, and sending a group NAME
* in the header is what the site's HTTP layer rejects.
*/
const GROUP_REF_PATTERN = /^#[0-9]+$/;
/** The site's `api_style` vocabulary, mapped onto this plugin's wire names. */
const API_STYLE_WIRES = /* @__PURE__ */ new Map([
	["chat", "chat"],
	["responses", "responses"],
	["anthropic", "anthropic"],
	["gemini", "genai"]
]);
/**
* Read a positive token count from an endpoint field.
* @param value - the raw JSON member.
* @returns the count, or undefined when the field is absent or not a positive integer.
*/
function tokenCount(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
/**
* Read one model's declared endpoint types.
* @param value - the raw `supported_endpoint_types` member.
* @returns the declared names, or undefined when the site declared none.
*/
function endpointTypes(value) {
	if (!Array.isArray(value)) return void 0;
	const names = value.filter((entry) => typeof entry === "string" && entry.length > 0);
	return names.length === 0 ? void 0 : names;
}
/**
* Read one model's declared input modalities.
* @param value - the raw `input_modalities` member.
* @returns the modalities this harness understands, or undefined when the site declared none.
*/
function inputModalities(value) {
	if (!Array.isArray(value)) return void 0;
	const names = value.filter((entry) => entry === "text" || entry === "image" || entry === "audio");
	return names.length === 0 ? void 0 : names;
}
/**
* Read one model's declared thinking-effort names.
* @param value - the raw `reasoning_levels` member.
* @returns the declared names in the site's order, or undefined when the site declared none.
*/
function reasoningLevelNames(value) {
	if (!Array.isArray(value)) return void 0;
	const names = value.filter((entry) => typeof entry === "string" && entry.length > 0);
	return names.length === 0 ? void 0 : names;
}
/**
* Read one model's declared wire.
* @param value - the raw `api_style` member.
* @returns the wire to dispatch through, or undefined when the site declared
* none this plugin knows.
*/
function apiStyleOf(value) {
	return typeof value === "string" ? API_STYLE_WIRES.get(value) : void 0;
}
/**
* Read one model's per-group wire overrides.
*
* Both members are normalized exactly like their global counterparts, but here
* an explicit `false` states something: it turns off a globally stateful
* model for one group.
*
* @param value - the raw `client_endpoints` member.
* @returns the overrides whose members this plugin understands, or undefined
* when the model declares none.
*/
function clientOverrides(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return void 0;
	const overrides = {};
	for (const [group, entry] of Object.entries(value)) {
		if (group.trim().length === 0) continue;
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const row = entry;
		const apiStyle = apiStyleOf(row.api_style);
		const statefulResponses = typeof row.responses_stateful === "boolean" ? row.responses_stateful : void 0;
		if (apiStyle === void 0 && statefulResponses === void 0) continue;
		overrides[group] = {
			...apiStyle === void 0 ? {} : { apiStyle },
			...statefulResponses === void 0 ? {} : { statefulResponses }
		};
	}
	return Object.keys(overrides).length === 0 ? void 0 : overrides;
}
/**
* Expand one pricing payload into one route per (group, model) pair.
* @param pricing - the loaded endpoint payload.
* @returns routes in endpoint order, group order preserved per model.
*/
function expandRoutes(pricing) {
	const routes = [];
	for (const model of pricing.models) for (const group of model.enable_groups) {
		const ratio = pricing.groupRatio[group];
		const groupRef = pricing.groupRefs[group];
		const client = model.client?.[group];
		const apiStyle = client?.apiStyle ?? model.apiStyle;
		const statefulResponses = (client?.statefulResponses ?? model.statefulResponses) === true ? true : void 0;
		routes.push({
			id: `${group}::${model.model_name}`,
			name: `${model.model_name} @ ${group}`,
			description: ratio === void 0 ? "分组倍率 1x" : `分组倍率 ${ratio}x`,
			group,
			...groupRef === void 0 ? {} : { groupRef },
			model: model.model_name,
			...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow },
			...model.maxTokens === void 0 ? {} : { maxTokens: model.maxTokens },
			...model.endpoints === void 0 ? {} : { endpoints: model.endpoints },
			...model.input === void 0 ? {} : { input: model.input },
			...model.reasoning === void 0 ? {} : { reasoning: model.reasoning },
			...apiStyle === void 0 ? {} : { apiStyle },
			...statefulResponses === void 0 ? {} : { statefulResponses }
		});
	}
	return routes;
}
/**
* Parse the endpoint's JSON into the consumed shape; unknown extra fields are
* ignored so the New API side can evolve.
* @param value - the parsed JSON body.
* @returns the normalized payload.
*/
function parsePricing(value) {
	if (typeof value !== "object" || value === null) throw new Error("neartoken: pricing payload is not an object");
	const record = value;
	const models = [];
	for (const entry of Array.isArray(record.data) ? record.data : []) {
		if (typeof entry !== "object" || entry === null) continue;
		const row = entry;
		const name = row.model_name;
		const groups = row.enable_groups;
		if (typeof name !== "string" || !Array.isArray(groups)) continue;
		const contextWindow = tokenCount(row.context_window);
		const maxTokens = tokenCount(row.max_tokens);
		const endpoints = endpointTypes(row.supported_endpoint_types);
		const input = inputModalities(row.input_modalities);
		const reasoning = reasoningLevelNames(row.reasoning_levels);
		const apiStyle = apiStyleOf(row.api_style);
		const statefulResponses = row.responses_stateful === true ? true : void 0;
		const client = clientOverrides(row.client_endpoints);
		models.push({
			model_name: name,
			enable_groups: groups.filter((group) => typeof group === "string"),
			...contextWindow === void 0 ? {} : { contextWindow },
			...maxTokens === void 0 ? {} : { maxTokens },
			...endpoints === void 0 ? {} : { endpoints },
			...input === void 0 ? {} : { input },
			...reasoning === void 0 ? {} : { reasoning },
			...apiStyle === void 0 ? {} : { apiStyle },
			...statefulResponses === void 0 ? {} : { statefulResponses },
			...client === void 0 ? {} : { client }
		});
	}
	const ratio = {};
	if (typeof record.group_ratio === "object" && record.group_ratio !== null) {
		for (const [group, value] of Object.entries(record.group_ratio)) if (typeof value === "number" && Number.isFinite(value)) ratio[group] = value;
	}
	const description = {};
	if (typeof record.usable_group === "object" && record.usable_group !== null) {
		for (const [group, value] of Object.entries(record.usable_group)) if (typeof value === "string" && value.length > 0) description[group] = value;
	}
	const refs = {};
	if (typeof record.group_refs === "object" && record.group_refs !== null) {
		for (const [group, value] of Object.entries(record.group_refs)) if (typeof value === "string" && GROUP_REF_PATTERN.test(value)) refs[group] = value;
	}
	return {
		models,
		groupRatio: ratio,
		groupDescription: description,
		groupRefs: refs
	};
}
/**
* Rank one route by its group's registry identity, for a stable catalog order.
*
* The site builds `enable_groups` by walking a Go map (`types.Set.Items()`), so
* the same group set answers a different order every time it rebuilds its
* pricing. Anything reading "the model's first offering" — the catalog caption,
* the menu's fallback group, and the request path of a conversation that never
* chose a group — would then move to another group on that rebuild. The
* registry reference is the one ordering key the site keeps across a rename and
* hands out increasing, so an order built on it changes only when the group set
* itself changes.
* @param route - one (group, model) route.
* @returns the reference number, or infinity for a group without one.
*/
function refRank(route) {
	const ref = route.groupRef;
	if (ref === void 0 || !GROUP_REF_PATTERN.test(ref)) return Number.POSITIVE_INFINITY;
	const id = Number.parseInt(ref.slice(1), 10);
	return Number.isSafeInteger(id) ? id : Number.POSITIVE_INFINITY;
}
/**
* Order every model's offerings by group identity instead of by the order the
* site happened to iterate its map in.
* @param routes - every (group, model) route, in whatever order the site sent.
* @returns the same routes, each model's offerings in a stable order.
*/
function stableCatalogOrder(routes) {
	const byModel = /* @__PURE__ */ new Map();
	for (const route of routes) {
		const listed = byModel.get(route.model);
		if (listed === void 0) byModel.set(route.model, [route]);
		else listed.push(route);
	}
	const ordered = [];
	for (const listed of byModel.values()) ordered.push(...listed.sort((left, right) => {
		const leftRank = refRank(left);
		const rightRank = refRank(right);
		if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1;
		if (left.group === right.group) return 0;
		return left.group < right.group ? -1 : 1;
	}));
	return ordered;
}
/** The public catalog: what an anonymous visitor may buy. */
const PUBLIC_PRICING_PATH = "/api/pricing";
/**
* The same catalog resolved for one account. The public endpoint answers
* anonymously, so it can never publish a group that exists only for one account
* or an internal group; this route authenticates with the relay key.
*/
const ACCOUNT_PRICING_PATH = "/api/dsh/device/pricing";
/**
* A stable, non-secret tag for one key, used only as a cache dimension.
* @param key - the stored relay key.
* @returns a short fingerprint that never carries the key itself.
*/
function keyFingerprint(key) {
	let hash = 0;
	for (const char of key) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 4294967291;
	return hash.toString(36);
}
/** Loads and caches the pricing payload for one adapter instance. */
var PricingDirectory = class {
	ctx;
	baseURL;
	ttlMs;
	apiKey;
	cache;
	inflight;
	/**
	* @param ctx - the owning plugin context (logging only).
	* @param baseURL - the site root, e.g. `https://neartoken.cc`.
	* @param ttlMs - how long one load stays fresh.
	* @param apiKey - the stored relay key, or undefined while signed out; the key
	* is what makes the catalog say which groups this account may use.
	*/
	constructor(ctx, baseURL, ttlMs, apiKey = async () => void 0) {
		this.ctx = ctx;
		this.baseURL = baseURL;
		this.ttlMs = ttlMs;
		this.apiKey = apiKey;
	}
	/**
	* Return the routes a chat request can use, reloading when the cache is
	* older than the TTL.
	* @param force - bypass the TTL and reload now.
	* @returns one route per (group, model); empty when the endpoint is unreachable.
	*/
	async load(force = false) {
		return (await this.catalog(force)).filter((route) => isChatOffering(route.model, route.endpoints));
	}
	/**
	* Return every route the site publishes, picture models included. The model
	* seat drops them; the image-generation setting is what needs them.
	* @param force - bypass the TTL and reload now.
	* @returns one route per (group, model); empty when the endpoint is unreachable.
	*/
	async catalog(force = false) {
		const key = await this.apiKey().catch(() => void 0);
		const identity = key === void 0 ? "" : keyFingerprint(key);
		const fresh = this.cache !== void 0 && this.cache.identity === identity && Date.now() - this.cache.at < this.ttlMs();
		if (!force && fresh && this.cache !== void 0) return this.cache.routes;
		if (this.inflight !== void 0 && this.inflight.identity === identity) return this.inflight.promise;
		const promise = this.readCatalog(key).then((loaded) => {
			if (!loaded.account && this.cache?.account === true && this.cache.identity === identity) {
				this.cache = {
					...this.cache,
					at: Date.now()
				};
				return this.cache.routes;
			}
			this.cache = {
				at: Date.now(),
				identity,
				routes: loaded.routes,
				account: loaded.account
			};
			return loaded.routes;
		}).catch((error) => {
			this.ctx.logger.warn("neartoken: pricing load failed", error);
			return this.cache?.routes ?? [];
		}).finally(() => {
			this.inflight = void 0;
		});
		this.inflight = {
			identity,
			promise
		};
		return promise;
	}
	/**
	* Read one catalog, preferring the account's own view.
	* @param key - the stored relay key, or undefined while signed out.
	* @returns the routes the site published for this caller, and whether they
	* came from the account route rather than the public fallback.
	*/
	async readCatalog(key) {
		if (key !== void 0) try {
			return {
				routes: await this.fetchRoutes(ACCOUNT_PRICING_PATH, {
					accept: "application/json",
					authorization: `Bearer ${key}`
				}),
				account: true
			};
		} catch (error) {
			this.ctx.logger.warn("neartoken: account catalog unavailable, falling back to the public one", error);
		}
		return {
			routes: await this.fetchRoutes(PUBLIC_PRICING_PATH, { accept: "application/json" }),
			account: false
		};
	}
	/**
	* @param path - the catalog route to read.
	* @param headers - what the route authenticates with, if anything.
	* @returns the expanded routes.
	*/
	async fetchRoutes(path, headers) {
		const response = await fetch(`${this.baseURL()}${path}`, { headers });
		if (!response.ok) throw new Error(`${path} answered ${response.status}`);
		return stableCatalogOrder(expandRoutes(parsePricing(await response.json())));
	}
};
//#endregion
//#region src/host/provider-mount.ts
/** The NearToken provider route, mounted at most once per process. */
var NearTokenProvider = class {
	ctx;
	deps;
	pricing;
	routes;
	directory;
	/**
	* @param ctx - the owning plugin context carrying `llm`.
	* @param deps - the route name, site root, and credential lookup.
	*/
	constructor(ctx, deps) {
		this.ctx = ctx;
		this.deps = deps;
		this.pricing = new PricingDirectory(ctx, deps.baseURL, deps.catalogTtlMs, async () => {
			try {
				return await deps.apiKey();
			} catch {
				return;
			}
		});
	}
	/** Whether the route is currently registered. */
	get mounted() {
		return this.routes !== void 0;
	}
	/**
	* Read the catalog the adapter advertises from, whitelist included.
	* @returns one route per (group, model), straight from the shared load.
	*/
	async catalog() {
		return await this.pricing.load();
	}
	/**
	* Read every route the site publishes, picture models included. The model
	* seat and the adapter only ever see the chat routes.
	* @returns one route per (group, model), from the shared load.
	*/
	async fullCatalog() {
		return await this.pricing.catalog();
	}
	/**
	* Register the adapter and its configurable-provider entry.
	* @returns after the route serves requests; a no-op when already mounted.
	*/
	mount() {
		if (this.routes !== void 0) return;
		const adapter = new NearTokenAdapter({
			routes: () => this.pricing.load(),
			enabled: this.deps.enabled,
			apiKey: this.deps.apiKey,
			baseURL: this.deps.relayBaseURL,
			defaultContextWindow: this.deps.defaultContextWindow,
			modelOverride: this.deps.modelOverride,
			attachments: this.deps.attachments,
			imagePolicy: this.deps.imagePolicy,
			antiDegrade: this.deps.antiDegrade,
			billing: this.deps.billing,
			privacy: this.deps.privacy,
			groups: this.deps.groups,
			preferredGroups: this.deps.preferredGroups,
			serviceTiers: this.deps.serviceTiers,
			...this.deps.parentSession === void 0 ? {} : { parentSession: this.deps.parentSession }
		});
		this.routes = this.ctx.llm.registerAdapter([this.deps.provider], adapter);
		this.directory = this.ctx.llm.registerConfigurableProviders([{
			provider: this.deps.provider,
			displayName: this.deps.displayName,
			settingsNs: this.deps.settingsNs,
			settingsPath: [],
			defaultBaseURL: this.deps.baseURL()
		}]);
	}
	/**
	* Announce the route again without dropping it.
	*
	* The catalog the adapter serves changed (the model whitelist), and a client
	* only refetches its model list after `llm/adapters-updated`. Re-declaring
	* the same route publishes that event in one synchronous section, so no
	* caller ever observes a provider that is missing — unlike unmount/mount,
	* which would leave a gap and make the picker flash.
	* @returns after the event was published; a no-op when not mounted.
	*/
	refresh() {
		if (this.routes === void 0) return;
		this.routes.replace([this.deps.provider]);
	}
	/**
	* Release the route, and with it every model it advertised.
	* @returns after the route is gone; a no-op when not mounted.
	*/
	unmount() {
		this.directory?.();
		this.routes?.();
		this.directory = void 0;
		this.routes = void 0;
	}
};
//#endregion
//#region src/host/relay.ts
/**
* Which origin the model-facing endpoints use.
*
* Every request that carries a conversation — chat completions, messages,
* responses, generateContent, images — goes through this origin; the dashboard
* endpoints (`/api/*`: pricing, usage, wallet, top-up) always stay on the site
* root, because the direct endpoint serves the relay only.
*
* @module
*/
/** Default host of the long-lived connection endpoint. */
const DEFAULT_DIRECT_ENDPOINT = "https://direct.neartoken.cc";
/**
* Pick the origin one `/v1` request is sent to.
*
* A custom address the reader stored wins over both origins the switch picks
* between: it is what they typed, so nothing else may override it.
* @param siteRoot - the configured site root, without a trailing slash.
* @param direct - whether the long-connection switch is on.
* @param endpoint - the configured direct endpoint, without a trailing slash.
* @param custom - the stored custom endpoint; empty while the reader set none.
* @returns the origin for the model-facing endpoints.
*/
function relayBaseURL(siteRoot, direct, endpoint = DEFAULT_DIRECT_ENDPOINT, custom = "") {
	const chosen = custom.trim();
	if (chosen !== "") return chosen.replace(/\/$/, "");
	return direct ? endpoint.replace(/\/$/, "") : siteRoot;
}
//#endregion
//#region src/host/browser.ts
/**
* Hand one address to the operating system's own browser.
*
* A page cannot do this itself: `window.open` stays inside whatever shell hosts
* the settings page, so on a desktop build it opens another application window
* instead of the user's browser — and on macOS a refused launch does nothing at
* all. The Host is an ordinary process on the user's machine, so it can ask the
* platform's own launcher, which is what the user expects.
*
* @module
*/
/** Schemes a confirmation page may use; anything else is not ours to launch. */
const ALLOWED_PROTOCOLS = ["http:", "https:"];
/**
* How each platform hands a URL to its default browser. Every entry is a
* command plus fixed arguments; the address is appended as the last argument,
* so nothing is ever passed through a shell.
*/
const LAUNCHERS = {
	darwin: ["open"],
	win32: ["rundll32", "url.dll,FileProtocolHandler"],
	linux: ["xdg-open"]
};
/**
* Start a command, detached, and resolve as soon as the process spawned. The
* browser outlives this Host on purpose, so its output is discarded and its
* handle is released.
* @param command - the executable.
* @param args - its arguments.
*/
function runDetached(command, args) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, [...args], {
			stdio: "ignore",
			detached: true
		});
		child.once("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}
/**
* Open one address in the user's default browser.
* @param address - the page to open; must be http(s).
* @param platform - the platform to launch on; defaults to this process's.
* @param launcher - the process launcher; injectable so this is testable.
* @throws {Error} when the address is not a page or the platform has no launcher.
*/
async function openInSystemBrowser(address, platform = process.platform, launcher = runDetached) {
	let parsed;
	try {
		parsed = new URL(address);
	} catch {
		throw new Error(`地址不是合法 URL：${address}`);
	}
	if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) throw new Error(`只能打开 http(s) 地址，收到 ${parsed.protocol}`);
	const launcherArgs = LAUNCHERS[platform];
	if (launcherArgs === void 0) throw new Error(`当前平台 ${platform} 没有已知的浏览器打开方式`);
	const [command, ...fixed] = launcherArgs;
	await launcher(command, [...fixed, address]);
}
//#endregion
//#region src/host/routes.ts
/** Bodies here are at most one short object; anything larger is hostile. */
const MAX_BODY_BYTES = 8192;
/** A whitelist body names up to a few thousand models, so it gets its own bound. */
const MAX_WHITELIST_BODY_BYTES = 65536;
/** A privacy body carries two short word lists, so it is bounded a little above them. */
const MAX_PRIVACY_BODY_BYTES = 32768;
/** How many entries one masking word list may hold. */
const MAX_PRIVACY_VALUES = 200;
/**
* @param ctx - a context that carries `webServer`.
* @param deps - the account and the disconnect callback.
*/
function registerNearTokenRoutes(ctx, deps) {
	let trust = ctx;
	ctx.inject(["connection:authentication"], (scope) => {
		trust = scope;
		scope.effect(() => () => {
			if (trust === scope) trust = ctx;
		});
	});
	/**
	* Mount one settings-page route, publishing a handler failure as JSON.
	*
	* A Host that receives a thrown handler has nowhere to put the reason: it logs
	* a warning and answers 400 with an empty body, so the page can report nothing
	* but a status code and the reader never learns what broke. Every route here
	* therefore reports its own failure — the whole stack, cause chain included.
	* @param path - the exact path the page calls.
	* @param handler - the route's own work.
	*/
	const mount = (path, handler) => {
		ctx.effect(() => ctx.webServer.register({
			kind: "exact",
			path,
			auth: "required",
			handler: async (req, res) => {
				try {
					await handler(req, res);
				} catch (error) {
					ctx.logger?.warn?.(`neartoken: ${path} failed`, error);
					sendFailure(res, error);
				}
			}
		}), `neartoken: ${path}`);
	};
	mount(STATUS_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "GET") {
			sendMethodNotAllowed(res, "GET");
			return;
		}
		sendJson(res, 200, await deps.account.status());
	});
	mount(REFRESH_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "POST");
			return;
		}
		req.resume();
		await deps.account.refreshWallet();
		sendJson(res, 200, await deps.account.status());
	});
	mount(USAGE_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "GET") {
			sendMethodNotAllowed(res, "GET");
			return;
		}
		const range = queryParam(req, "range") ?? "day";
		if (!isUsageRange(range)) {
			sendJson(res, 400, {
				code: "bad-request",
				message: "range 必须是 day / week / month"
			});
			return;
		}
		sendJson(res, 200, await deps.usage(range));
	});
	mount(AUTHORIZE_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "POST");
			return;
		}
		if (!jsonBody(req)) {
			req.resume();
			sendJson(res, 200, await deps.account.begin());
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		sendJson(res, 200, await deps.account.begin(normalizeAffiliateCode(body.affCode)));
	});
	mount(OPEN_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "POST");
			return;
		}
		req.resume();
		const { pending } = await deps.account.status();
		if (pending === void 0) {
			sendJson(res, 409, {
				code: "no-authorization",
				message: "没有正在进行的授权"
			});
			return;
		}
		await deps.openInBrowser(pending.verificationUriComplete);
		sendJson(res, 200, { ok: true });
	});
	mount(CANCEL_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "POST");
			return;
		}
		await deps.account.cancel();
		sendJson(res, 200, { ok: true });
	});
	mount(LOGOUT_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "POST");
			return;
		}
		await deps.account.signOut();
		deps.onDisconnect();
		sendJson(res, 200, { ok: true });
	});
	mount(MODELS_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			sendJson(res, 200, await deps.models());
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_WHITELIST_BODY_BYTES);
		if (body === void 0) return;
		const enabled = parseEnabled(body.enabled);
		if (enabled === void 0) {
			sendJson(res, 400, {
				code: "bad-request",
				message: "enabled 必须是模型名数组"
			});
			return;
		}
		let meta;
		if (body.meta !== void 0) {
			meta = parseMeta(body.meta);
			if (meta === void 0) {
				sendJson(res, 400, {
					code: "bad-request",
					message: "meta 必须是每模型的 { contextWindow?, maxTokens?, input? }"
				});
				return;
			}
		}
		await deps.saveModels(enabled, meta);
		sendJson(res, 200, { ok: true });
	});
	mount(IMAGES_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			sendJson(res, 200, await deps.images());
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_WHITELIST_BODY_BYTES);
		if (body === void 0) return;
		const refusal = await deps.saveImages(body);
		if (refusal !== void 0) {
			sendJson(res, 400, {
				code: "bad-request",
				message: refusal.message
			});
			return;
		}
		sendJson(res, 200, { ok: true });
	});
	mount(PRIVACY_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			sendJson(res, 200, deps.privacy(queryParam(req, "session")));
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_PRIVACY_BODY_BYTES);
		if (body === void 0) return;
		const patch = parsePrivacyPatch(body);
		if (typeof patch === "string") {
			sendJson(res, 400, {
				code: "bad-request",
				message: patch
			});
			return;
		}
		await deps.savePrivacy(patch);
		sendJson(res, 200, { ok: true });
	});
	mount(LINK_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			sendJson(res, 200, deps.link());
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		const patch = parseLinkPatch(body);
		if (typeof patch === "string") {
			sendJson(res, 400, {
				code: "bad-request",
				message: patch
			});
			return;
		}
		await deps.saveLink(patch);
		sendJson(res, 200, { ok: true });
	});
	mount(GUARD_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			sendJson(res, 200, deps.guard());
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		if (typeof body.enabled !== "boolean") {
			sendJson(res, 400, {
				code: "bad-request",
				message: "enabled 必须是布尔值"
			});
			return;
		}
		await deps.saveGuard(body.enabled);
		sendJson(res, 200, { ok: true });
	});
	mount(GROUP_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			const session = queryParam(req, "session") ?? "";
			const model = queryParam(req, "model") ?? "";
			if (session === "" || model === "") {
				sendJson(res, 400, {
					code: "bad-request",
					message: "session 和 model 都必须给出"
				});
				return;
			}
			sendJson(res, 200, await deps.group(session, model));
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		const session = typeof body.session === "string" ? body.session : "";
		const model = typeof body.model === "string" ? body.model : "";
		const group = typeof body.group === "string" ? body.group : "";
		if (session === "" || model === "" || group === "") {
			sendJson(res, 400, {
				code: "bad-request",
				message: "session、model 和 group 都必须是非空字符串"
			});
			return;
		}
		if (body.remember !== void 0 && typeof body.remember !== "boolean") {
			sendJson(res, 400, {
				code: "bad-request",
				message: "remember 必须是布尔值"
			});
			return;
		}
		const refusal = await deps.saveGroup({
			session,
			model,
			group,
			...body.remember === void 0 ? {} : { remember: body.remember }
		});
		if (refusal !== void 0) {
			sendJson(res, 409, {
				code: "group-refused",
				message: refusal.message
			});
			return;
		}
		sendJson(res, 200, { ok: true });
	});
	mount(SERVICE_TIER_PATH, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			const session = queryParam(req, "session") ?? "";
			const model = queryParam(req, "model") ?? "";
			if (session === "" || model === "") {
				sendJson(res, 400, {
					code: "bad-request",
					message: "session 和 model 都必须给出"
				});
				return;
			}
			sendJson(res, 200, await deps.serviceTier(session, model));
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		const session = typeof body.session === "string" ? body.session : "";
		const model = typeof body.model === "string" ? body.model : "";
		if (session === "" || model === "") {
			sendJson(res, 400, {
				code: "bad-request",
				message: "session 和 model 都必须是非空字符串"
			});
			return;
		}
		if (!isServiceTier(body.tier)) {
			sendJson(res, 400, {
				code: "bad-request",
				message: "tier 只能是 default、fast 或 ultrafast"
			});
			return;
		}
		const refusal = await deps.saveServiceTier({
			session,
			model,
			tier: body.tier
		});
		if (refusal !== void 0) {
			sendJson(res, 409, {
				code: "tier-refused",
				message: refusal.message
			});
			return;
		}
		sendJson(res, 200, { ok: true });
	});
	mount(TOPUP_PATH$1, async (req, res) => {
		if (rejected(trust, req, res)) return;
		if (req.method === "GET") {
			try {
				sendJson(res, 200, await deps.topupInfo());
			} catch (error) {
				sendJson(res, 409, refusalOf(error));
			}
			return;
		}
		if (req.method !== "POST") {
			sendMethodNotAllowed(res, "GET, POST");
			return;
		}
		const body = await readJsonObject(req, res, MAX_BODY_BYTES);
		if (body === void 0) return;
		const amount = typeof body.amount === "number" ? body.amount : void 0;
		const paymentMethod = typeof body.paymentMethod === "string" ? body.paymentMethod : void 0;
		if (amount === void 0 || paymentMethod === void 0) {
			sendJson(res, 400, {
				code: "bad-request",
				message: "amount 与 paymentMethod 为必填"
			});
			return;
		}
		let order;
		try {
			order = await deps.createTopup(amount, paymentMethod);
		} catch (error) {
			sendJson(res, 409, refusalOf(error));
			return;
		}
		await deps.openInBrowser(deps.baseURL().replace(/\/$/, "") + order.payUrl);
		sendJson(res, 200, {
			ok: true,
			tradeNo: order.tradeNo
		});
	});
	if (deps.billing !== void 0) {
		const readBilling = deps.billing;
		mount(BILLING_PATH, async (req, res) => {
			if (rejected(trust, req, res)) return;
			if (req.method !== "POST") {
				sendMethodNotAllowed(res, "POST");
				return;
			}
			const body = await readJsonObject(req, res, MAX_BODY_BYTES);
			if (body === void 0) return;
			const sessionId = typeof body.sessionId === "string" && body.sessionId !== "" ? body.sessionId : void 0;
			const model = typeof body.model === "string" ? body.model : "";
			if (sessionId === void 0) {
				sendJson(res, 400, {
					code: "bad-request",
					message: "sessionId is required"
				});
				return;
			}
			const billing = body.billing === "open" || body.billing === "update" ? "update" : void 0;
			const range = typeof body.visible === "object" && body.visible !== null ? body.visible : void 0;
			const visible = typeof range?.from === "number" && typeof range.to === "number" && Number.isFinite(range.from) && Number.isFinite(range.to) ? {
				from: range.from,
				to: range.to
			} : void 0;
			sendJson(res, 200, await readBilling({
				sessionId,
				model,
				billing,
				...visible !== void 0 ? { visible } : {}
			}));
		});
	}
	if (deps.spotlight !== void 0 && deps.saveSpotlight !== void 0) {
		const getSpotlight = deps.spotlight;
		const setSpotlight = deps.saveSpotlight;
		mount(SPOTLIGHT_PATH, async (req, res) => {
			if (rejected(trust, req, res)) return;
			if (req.method === "GET") {
				sendJson(res, 200, await getSpotlight());
				return;
			}
			if (req.method !== "POST") {
				sendMethodNotAllowed(res, "GET, POST");
				return;
			}
			const body = await readJsonObject(req, res, MAX_BODY_BYTES);
			if (body === void 0) return;
			const parsed = parseSpotlightPatch(body);
			if (typeof parsed === "string") {
				sendJson(res, 400, {
					code: "bad-request",
					message: parsed
				});
				return;
			}
			await setSpotlight(parsed);
			sendJson(res, 200, await getSpotlight());
		});
	}
	if (deps.probeSpotlight !== void 0) {
		const probe = deps.probeSpotlight;
		mount(SPOTLIGHT_PROBE_PATH, async (req, res) => {
			if (rejected(trust, req, res)) return;
			if (req.method !== "POST") {
				sendMethodNotAllowed(res, "POST");
				return;
			}
			const body = await readJsonObject(req, res, MAX_BODY_BYTES);
			if (body === void 0) return;
			const model = typeof body.model === "string" ? body.model : void 0;
			const group = typeof body.group === "string" ? body.group : void 0;
			sendJson(res, 200, await probe(model, group));
		});
	}
	if (deps.spotlightTrace !== void 0) {
		const readTrace = deps.spotlightTrace;
		const readRecent = deps.spotlightRecentTraces;
		const readVersion = deps.spotlightTraceVersion;
		mount(SPOTLIGHT_TRACE_PATH, async (req, res) => {
			if (rejected(trust, req, res)) return;
			if (req.method !== "GET") {
				sendMethodNotAllowed(res, "GET");
				return;
			}
			const callId = queryParam(req, "callId");
			if (callId !== void 0) {
				const trace = readTrace(callId);
				if (trace === void 0) {
					sendJson(res, 404, {
						code: "not-found",
						message: "no spotlight trace for this callId"
					});
					return;
				}
				sendJson(res, 200, trace);
				return;
			}
			const sessionId = queryParam(req, "sessionId");
			const sinceRaw = queryParam(req, "version");
			const afterSeqRaw = queryParam(req, "afterSeq");
			const currentVersion = readVersion?.(sessionId) ?? 0;
			if (sinceRaw !== void 0 && Number.parseInt(sinceRaw, 10) === currentVersion) {
				sendJson(res, 200, {
					version: currentVersion,
					unchanged: true
				});
				return;
			}
			const parsedAfterSeq = afterSeqRaw === void 0 ? void 0 : Number.parseInt(afterSeqRaw, 10);
			const snapshot = readRecent?.(sessionId, parsedAfterSeq !== void 0 && Number.isFinite(parsedAfterSeq) ? parsedAfterSeq : void 0) ?? {
				version: currentVersion,
				incremental: false,
				traces: [],
				diag: { seenCalls: 0 }
			};
			sendJson(res, 200, {
				version: snapshot.version,
				...snapshot.incremental ? { incremental: true } : {},
				traces: snapshot.traces,
				diag: snapshot.diag
			});
		});
	}
}
/**
* Turn a top-up failure into the body the page acts on.
* @param error - whatever the account threw.
* @returns the status-free refusal body.
*/
function refusalOf(error) {
	const reason = error instanceof NearTokenTopupError ? error.reason : "refused";
	return {
		code: reason === "not-dsh" ? "not-dsh" : reason,
		message: error instanceof Error ? error.message : String(error)
	};
}
/**
* Read the endpoint fields out of one untrusted link body.
*
* Only the three fields the page may move are read, and each is checked here so
* an unusable address is refused before it reaches the stored setting.
* @param body - the parsed request body.
* @returns the patch to store, or the refusal to answer.
*/
function parseLinkPatch(body) {
	const { direct, custom, endpoint, customSwitch } = body;
	if (direct === void 0 && custom === void 0 && endpoint === void 0 && customSwitch === void 0) return "请求里没有要保存的字段";
	if (direct !== void 0 && typeof direct !== "boolean") return "direct 必须是布尔值";
	if (custom !== void 0 && typeof custom !== "boolean") return "custom 必须是布尔值";
	if (customSwitch !== void 0 && typeof customSwitch !== "boolean") return "customSwitch 必须是布尔值";
	if (endpoint !== void 0) {
		if (typeof endpoint !== "string") return "endpoint 必须是字符串";
		if (!isEndpointAddress(endpoint)) return "自定义端点必须是 http(s) 地址";
	}
	return {
		...typeof direct === "boolean" ? { direct } : {},
		...typeof custom === "boolean" ? { custom } : {},
		...typeof endpoint === "string" ? { endpoint: endpoint.trim() } : {},
		...typeof customSwitch === "boolean" ? { customSwitch } : {}
	};
}
/**
* Whether a request declares a JSON body, i.e. whether there is anything to read.
* @param req - the request under test.
* @returns true when the body is declared as JSON.
*/
function jsonBody(req) {
	return text(String(req.headers["content-type"]).split(";", 1)[0]?.trim().toLowerCase()) === "application/json";
}
/**
* Answer an untrusted or unauthenticated request.
* @param ctx - the context the fence reads `connection` through. It must
*   declare `connection.authentication` when the Host provides that
*   sub-service, because cordis resolves `admit`'s own member read against
*   this context's inject declaration.
* @param req - the request under test.
* @param res - the response to refuse on.
* @returns true when the request was refused and the response is complete.
*/
function rejected(ctx, req, res) {
	const connection = ctx.get("connection");
	const admission = connection?.admit?.(req);
	if (admission !== void 0) {
		if ("peer" in admission) return false;
		res.statusCode = admission.rejection;
		res.end();
		return true;
	}
	const rejection = connection?.requestRejection?.(req);
	if (rejection === void 0) return false;
	res.statusCode = rejection;
	res.end();
	return true;
}
/** How deep a cause chain is followed before it stops explaining anything. */
const CAUSE_DEPTH = 5;
/**
* Render one thrown value as the complete diagnostic the page shows.
*
* The stack, then every `cause` beneath it: a route failure used to reach the
* reader as a bare status code, and a shortened sentence would reach them as a
* sentence that does not say where it came from.
* @param error - whatever the handler threw.
* @returns the text to publish.
*/
function describeFailure(error) {
	const parts = [];
	let current = error;
	for (let depth = 0; depth < CAUSE_DEPTH && current !== void 0; depth += 1) {
		if (!(current instanceof Error)) {
			parts.push(thrownText(current));
			break;
		}
		parts.push(current.stack ?? `${current.name}: ${current.message}`);
		current = current.cause;
	}
	return parts.join("\n\ncaused by: ");
}
/**
* Render a thrown value that is not an `Error` as text.
* @param value - whatever was thrown.
* @returns its own text, its JSON form, or its string form.
*/
function thrownText(value) {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value) ?? String(value);
	} catch (_error) {
		return String(value);
	}
}
/**
* Answer a handler's thrown value with the full diagnostic.
*
* A response already on the wire cannot carry it, so the socket is closed
* instead — the one case where the page learns nothing new. Everything else is
* a 500 whose message the page prints verbatim.
* @param res - the response to answer on.
* @param error - whatever the handler threw.
*/
function sendFailure(res, error) {
	if (res.headersSent) {
		res.destroy();
		return;
	}
	sendJson(res, 500, {
		code: "internal",
		message: describeFailure(error)
	});
}
/** JSON response (no-store: every answer here is a live fact). */
function sendJson(res, status, payload) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(payload));
}
/** 405 with the route's supported methods. */
function sendMethodNotAllowed(res, allow) {
	res.statusCode = 405;
	res.setHeader("allow", allow);
	res.end();
}
/**
* Collect a bounded JSON object request body.
* @param req - the request to read.
* @param res - the response to answer on when the body is unusable.
* @param limit - largest accepted body, in bytes.
* @returns the parsed object, or undefined once a refusal was sent.
*/
async function readJsonObject(req, res, limit = MAX_BODY_BYTES) {
	if (text(String(req.headers["content-type"]).split(";", 1)[0]?.trim().toLowerCase()) !== "application/json") {
		sendJson(res, 415, {
			code: "unsupported-media-type",
			message: "content-type 必须是 application/json"
		});
		return;
	}
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.byteLength;
		if (size > limit) {
			req.resume();
			sendJson(res, 413, {
				code: "payload-too-large",
				message: "请求体过大"
			});
			return;
		}
		chunks.push(chunk);
	}
	let parsed;
	try {
		parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch (_error) {
		sendJson(res, 400, {
			code: "bad-request",
			message: "请求体不是合法 JSON"
		});
		return;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		sendJson(res, 400, {
			code: "bad-request",
			message: "请求体必须是 JSON 对象"
		});
		return;
	}
	return parsed;
}
/**
* Read one query parameter off a request.
* @param req - the request to read.
* @param name - the parameter name.
* @returns the value, or undefined when the request carries none.
*/
function queryParam(req, name) {
	const url = req.url ?? "";
	const mark = url.indexOf("?");
	const search = mark === -1 ? "" : url.slice(mark + 1);
	const value = new URLSearchParams(search).get(name);
	return value === null ? void 0 : text(value);
}
/** One non-empty string member, or undefined. */
function text(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/**
* Validate one privacy patch off the wire.
*
* A field the body leaves out stays absent, and the Host keeps its stored value:
* turning masking on must not clear the word lists that were already there.
* @param body - the decoded request body.
* @returns the accepted fields, or the reason the body cannot be stored.
*/
function parsePrivacyPatch(body) {
	const patch = {};
	for (const field of [
		"enabled",
		"secrets",
		"personal",
		"paths"
	]) {
		const value = body[field];
		if (value === void 0) continue;
		if (typeof value !== "boolean") return `${field} 必须是 true 或 false`;
		patch[field] = value;
	}
	for (const field of ["words", "allow"]) {
		const value = body[field];
		if (value === void 0) continue;
		if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) return `${field} 必须是字符串数组`;
		patch[field] = value.map((entry) => entry.trim()).filter((entry) => entry !== "").slice(0, MAX_PRIVACY_VALUES);
	}
	return patch;
}
function parseSpotlightPatch(body) {
	const patch = {};
	if (body.enabled !== void 0) {
		if (typeof body.enabled !== "boolean") return "enabled 必须是 true 或 false";
		patch.enabled = body.enabled;
	}
	if (body.showVisualization !== void 0) {
		if (typeof body.showVisualization !== "boolean") return "showVisualization 必须是 true 或 false";
		patch.showVisualization = body.showVisualization;
	}
	if (body.model !== void 0) {
		if (typeof body.model !== "string") return "model 必须是字符串";
		patch.model = body.model.trim();
	}
	if (body.group !== void 0) {
		if (typeof body.group !== "string") return "group 必须是字符串";
		patch.group = body.group.trim();
	}
	if (body.thinking !== void 0) {
		const normalized = normalizeSpotlightThinking(body.thinking);
		if (normalized === void 0) return "thinking 必须是 low / med / high / max";
		patch.thinking = normalized;
	}
	if (body.budgetChars !== void 0) {
		if (typeof body.budgetChars !== "number" || !Number.isFinite(body.budgetChars) || body.budgetChars < 400 || body.budgetChars > 2e4) return "budgetChars 必须是 400 到 20000 之间的整数";
		patch.budgetChars = Math.trunc(body.budgetChars);
	}
	if (body.threshold !== void 0) {
		if (typeof body.threshold !== "number" || !Number.isFinite(body.threshold) || body.threshold < 0 || body.threshold > 1) return "threshold 必须是 0 到 1 之间的数字";
		patch.threshold = body.threshold;
	}
	if (body.minChars !== void 0) {
		if (typeof body.minChars !== "number" || !Number.isFinite(body.minChars) || body.minChars < 0) return "minChars 必须是非负整数";
		patch.minChars = Math.trunc(body.minChars);
	}
	if (body.timeoutMs !== void 0) {
		if (typeof body.timeoutMs !== "number" || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 1e3) return "timeoutMs 必须 >= 1000";
		patch.timeoutMs = Math.trunc(body.timeoutMs);
	}
	return patch;
}
//#endregion
//#region src/index.ts
/**
* Host loader entry for the NearToken provider plugin: a sign-in surface for
* NearToken, the provider route that sign-in inserts, and the browser half
* (src/client) that renders both the settings page and the grouped model seat.
*
* The route is inserted only while an API key is stored — see
* {@link NearTokenProvider} — so a fresh install shows no NearToken models until
* the user signs in from the settings page.
*/
/** The single provider route this plugin owns. */
const PROVIDER = "neartoken";
/** Display name of that route wherever the application lists it. */
const DISPLAY_NAME = "NearToken";
/** Settings namespace the configurable-provider entry reports. */
const SETTINGS_NS = "ui-neartoken-provider";
/**
* The credential reference the placeholder derivation secret is stored under.
*
* A placeholder is a keyed hash of the value it stands for, so the secret decides
* every code: the same value must derive the same one for as long as a
* conversation can come back — past a restart included, or the signature an
* upstream issued for a thinking block would no longer match its own text.
*/
const PRIVACY_KEY_REF = "NEARTOKEN_PRIVACY_KEY";
/**
* The context window every model reports until something better answers.
*
* A harness model without one loses automatic compaction outright, so this
* cannot be optional. 200K is the smallest capacity among the chat models the
* site typically offers: guessing low costs an early summary, guessing high
* costs a rejected request.
*/
const DEFAULT_CONTEXT_WINDOW = 2e5;
/**
* One field's description in both UI languages.
*
* schemastery keeps `.i18n()` messages in `meta.description`, keyed by language
* id, and that map is the shape both readers already understand: dsh-go's
* `LocalizedText` picks the App's language out of it, and the config-schema
* projector publishes the map with `en` as the plain text. A bare
* `.description()` string would leave the App nothing to translate.
* @param en - the English sentence, which is also the untagged text.
* @param zh - the Chinese sentence, which the App shows for a Chinese locale.
* @returns the message map `.i18n()` takes.
*/
function bilingual(en, zh) {
	return {
		en,
		zh
	};
}
/** One operator-stated fact about one bare model name. */
const modelOverride = z.object({
	/** Context capacity in tokens. */
	contextWindow: z.number().step(1).min(1).i18n(bilingual("Context capacity in tokens.", "上下文容量，单位 token")),
	/** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
	maxTokens: z.number().step(1).min(1).i18n(bilingual("Output ceiling in tokens; the only source that puts max_tokens on the wire.", "输出上限，单位 token；填了才会在请求里带上 max_tokens")),
	/** Selectable reasoning levels, for a model no catalog entry describes. */
	reasoning: z.array(z.string()).i18n(bilingual("Selectable reasoning levels, in the order the selector shows them.", "可选的思考档位，按这里的顺序显示")),
	/** Input modalities (`text` / `image` / `audio`); without `image` the harness refuses image requests. */
	input: z.array(z.string()).i18n(bilingual("Input modalities (text / image / audio); without image the harness refuses image requests.", "输入类型（text / image / audio）；没有 image 时不会发送图片"))
});
/** Configuration surface; prototype keeps every knob optional. */
const Config = z.object({
	/** Site root without a trailing slash. */
	baseURL: z.string().default("https://neartoken.cc").i18n(bilingual("Site root without a trailing slash.", "站点根地址，不带结尾的 /，例如 https://neartoken.cc")),
	/**
	* Origin the long-connection switch moves the model-facing `/v1` family to.
	* The dashboard endpoints (`/api/*`) stay on `baseURL` either way.
	*/
	directEndpoint: z.string().default(DEFAULT_DIRECT_ENDPOINT).i18n(bilingual("Origin the long-connection switch moves the model-facing /v1 family to; the /api routes stay on the site root.", "长连接开关把模型请求迁到的直连地址；站点接口仍然走站点根地址")),
	/**
	* The long-connection switch: whether `/v1` requests leave from
	* `directEndpoint` instead of the site root. Volatile, so the model picker's
	* toggle reaches this running plugin without a remount.
	*/
	directLink: z.boolean().default(false).volatile().i18n(bilingual("The long-connection switch: whether /v1 requests leave from directEndpoint instead of the site root.", "长连接开关：模型请求是否改从直连地址发出")),
	/**
	* The custom endpoint: the address the settings page stores, and whether the
	* model-facing `/v1` family should use it instead of the site root or
	* `directEndpoint`. One record so a save stores the switch and the address
	* together; volatile, so the switch takes effect without a remount.
	*/
	customEndpoint: z.object({
		/** Whether the stored address overrides both of the other origins. */
		enabled: z.boolean().default(false).i18n(bilingual("Whether the stored address overrides both of the other origins.", "是否用这个地址替代站点根地址和直连地址")),
		/** The address, without a trailing slash; empty until the reader fills one in. */
		url: z.string().default("").i18n(bilingual("The address, without a trailing slash; empty until one is filled in.", "端点地址，不带结尾的 /"))
	}).volatile().i18n(bilingual("The custom endpoint: the address the settings page stores, and whether it overrides the other two origins.", "自定义端点：设置页保存的地址，以及是否用它替代上面两个地址")),
	/**
	* Whether the model seat's menu offers the custom-endpoint switch at all.
	* The switch itself stays on the settings page either way; this only hides
	* the per-menu shortcut. Volatile, so the settings page's toggle reaches
	* this running plugin without a remount.
	*/
	seatCustomSwitch: z.boolean().default(true).volatile().i18n(bilingual("Whether the model menu offers the custom-endpoint switch.", "模型菜单是否显示“使用自定义端点”开关")),
	/**
	* The anti-degradation switch: whether a Gemini-4 request body carries the
	* harness's file-reference guidance in Chinese instead of English. Volatile,
	* so the model picker's toggle reaches this running plugin without a remount.
	*/
	antiDegrade: z.boolean().default(false).volatile().i18n(bilingual("Whether a Gemini-4 request body carries the file-reference guidance in Chinese instead of English.", "防降智：把 Gemini-4 请求里的文件引用说明改写成中文再发出")),
	/**
	* The masking switch: whether a request body has its private spans replaced
	* with placeholders before it leaves for the site, and the answer's values put
	* back. Volatile, so a save on the settings page reaches the next request
	* without a remount.
	*/
	privacy: z.object({
		/** Whether masking runs at all. */
		enabled: z.boolean().default(false).i18n(bilingual("Whether private spans are replaced with placeholders before a request leaves.", "发送前是否把私密内容替换成占位符")),
		/** Whether keys, tokens, passwords and private keys are masked. */
		secrets: z.boolean().default(true).i18n(bilingual("Whether keys, tokens, passwords and private keys are masked.", "遮蔽密钥、令牌、密码和私钥")),
		/** Whether emails, phone and card numbers, and private addresses are masked. */
		personal: z.boolean().default(true).i18n(bilingual("Whether emails, phone and card numbers, and private addresses are masked.", "遮蔽邮箱、手机号、卡号与内网地址")),
		/** Whether the user name inside a home directory is masked. */
		paths: z.boolean().default(false).i18n(bilingual("Whether the user name inside a home directory is masked.", "遮蔽主目录里的用户名")),
		/** The user's own words: names, hosts, project codenames. */
		words: z.array(z.string()).default([]).i18n(bilingual("Words of your own to mask wherever they appear: names, hosts, codenames.", "自己的词表：人名、主机名、项目代号，出现在哪里都遮蔽")),
		/** Values that go as written whichever rule finds them. */
		allow: z.array(z.string()).default([]).i18n(bilingual("Values that go as written, whichever rule would have masked them.", "放行名单：这些值原样发出，不被任何规则遮蔽"))
	}).volatile().i18n(bilingual("Masking: whether a request body carries placeholders instead of the private values in it.", "隐私替换：请求体里的私密内容改由占位符代替")),
	/** Credential reference the sign-in writes and the adapter resolves. */
	apiKeyEnv: z.string().default("NEARTOKEN_API_KEY").i18n(bilingual("Credential reference the sign-in writes and the adapter resolves.", "登录写入、模型请求读取的凭据名，通常不用改")),
	/** How long one pricing load stays fresh, in milliseconds. */
	catalogTtlMs: z.number().default(3e5).i18n(bilingual("How long one pricing load stays fresh, in milliseconds.", "模型与分组清单缓存多久，单位毫秒")),
	/**
	* The capacity every model reports when the site does not declare one. Set it
	* below the smallest model the site offers.
	*/
	defaultContextWindow: z.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW).i18n(bilingual("The capacity every model reports when the site does not declare one; set it below the smallest model the site offers.", "站点没写上下文时按多少 token 计算，请填得比站点最小的模型更低")),
	/**
	* Per-model corrections, keyed by bare model name: the way to fix a capacity
	* or teach a brand-new model its reasoning levels without publishing a new
	* plugin version. Anything here wins over the site.
	*/
	modelOverrides: z.dict(modelOverride).default({}).i18n(bilingual("Per-model corrections keyed by bare model name: fix a capacity or teach a new model its reasoning levels; anything here wins over the site.", "按模型名（不带分组）校正容量和思考档位，这里的值优先于站点")),
	/**
	* The model whitelist: the catalog models the settings page keeps visible.
	* Empty means no whitelist, so every model the site offers is advertised.
	* Volatile, so the page's save reaches the running plugin through Settings
	* without remounting it.
	*/
	enabledModels: z.array(z.string()).default([]).volatile().i18n(bilingual("The model whitelist: the catalog models kept visible; empty advertises every model the site offers.", "白名单：保留可见的模型名，留空就是站点所有模型都显示")),
	/**
	* Saved preferred group reference (`"#3"`) keyed by bare model id.
	* Reused when a new conversation selects that model or when the current
	* conversation's group is not offered by it. Volatile, so picking a group
	* persists to the profile patch without remounting the plugin.
	*/
	preferredGroups: z.dict(z.string()).default({}).volatile().i18n(bilingual("Preferred group reference (e.g. \"#3\") keyed by bare model id, reused when a session has no matching choice.", "模型偏好分组引用（如 \"#3\"），按裸模型名索引；新对话或当前会话无匹配分组时自动选中")),
	/**
	* Per-model meta overrides the settings page edits beside the whitelist,
	* keyed by bare model name. Each member wins over the operator's
	* `modelOverrides` entry and the site's declaration alike; omitted members
	* fall through. Volatile like the whitelist, so the page's save reaches the
	* running plugin without a remount.
	*/
	modelMeta: z.dict(z.object({
		contextWindow: z.number().step(1).min(1).i18n(bilingual("Context capacity in tokens.", "上下文容量，单位 token")),
		maxTokens: z.number().step(1).min(1).i18n(bilingual("Output ceiling in tokens.", "输出上限，单位 token")),
		input: z.array(z.union([
			z.const("text"),
			z.const("image"),
			z.const("audio")
		])).i18n(bilingual("Input modalities (text / image / audio).", "输入类型（text / image / audio）"))
	})).default({}).volatile().i18n(bilingual("Per-model meta overrides edited beside the whitelist, keyed by bare model name; each member wins over modelOverrides and the site alike.", "与白名单一起编辑的模型信息覆盖，按模型名索引，优先于 modelOverrides 与站点")),
	/**
	* Longest edge, in pixels, of one image on the wire. A model reads a picture
	* through a fixed visual grid, so detail past roughly 2048 pixels on the long
	* edge is billed and uploaded without being seen; a larger image is scaled down
	* to this bound before it is sent.
	*/
	imageMaxEdge: z.number().step(1).min(1).default(2048).i18n(bilingual("Longest edge one request image keeps, in pixels; a larger image is scaled down before it is sent.", "一张图发出前保留的最长边，单位像素，超出会被缩小")),
	/**
	* Encoded-byte ceiling for one request image. An image already inside both
	* bounds travels unchanged; one that is not is re-encoded down through the
	* encoder's quality ladder until it fits, converting a screenshot PNG to JPEG
	* or WebP on the way.
	*/
	imageMaxBytes: z.number().step(1).min(1024).default(2097152).i18n(bilingual("Encoded-byte ceiling for one request image; a larger one is re-encoded down until it fits.", "一张图发出前的体积上限，超出会重新压缩到上限内")),
	/**
	* How long one picture may take. The site's image models routinely need
	* 25-60 seconds, and a discounted group measured 114 seconds on a good day, so
	* the default leaves room for that rather than sitting just above the median.
	*/
	imageTimeoutMs: z.number().step(1).min(5e3).default(3e5).i18n(bilingual("How long one picture may take, in milliseconds.", "一张图最多等多久，单位毫秒")),
	/**
	* The image-generation setting: whether the `generate_image` tool is mounted
	* for this profile, and the group each enabled picture model bills to. Off by
	* default — a profile that never draws pays for no tool row. Volatile like the
	* whitelist, so the settings page's save reaches the running plugin without a
	* remount.
	*/
	imageGeneration: z.object({
		/** Whether the tool is mounted. */
		enabled: z.boolean().default(false).i18n(bilingual("Whether the generate_image tool is mounted for this profile.", "是否为这个配置挂上 generate_image 画图工具")),
		/** Bare model name to the group name its requests route through. */
		models: z.dict(z.string()).default({}).i18n(bilingual("Bare model name to the group name its requests route through.", "画图模型对应的分组，按裸模型名索引"))
	}).volatile().i18n(bilingual("The image-generation setting: whether generate_image is mounted, and the group each enabled picture model bills to.", "图像生成：开关，以及每个模型画图时走哪个分组")),
	/**
	* The web-search setting: whether `exa_search` / `exa_fetch` are mounted, the
	* group they bill to, and the budgets that decide a call's cost and context.
	* On by default — a search costs a fraction of a picture, and a profile that
	* has no Exa channel simply gets a clear refusal instead of a hidden tool.
	* Volatile, so a save reaches this running plugin without a remount.
	*/
	exaSearch: z.object({
		/** Whether the tools are mounted. */
		enabled: z.boolean().default(true).i18n(bilingual("Whether exa_search and exa_fetch are mounted for this profile.", "是否为这个配置挂上 exa_search / exa_fetch 联网工具")),
		/** Group every call bills to; empty takes the catalog's first offering. */
		group: z.string().default("").i18n(bilingual("Group every call bills to; empty takes the catalog's first offering.", "每次搜索走哪个分组，留空用清单里的第一个")),
		/** Most results one search may return. Money and context both grow with it. */
		maxResults: z.number().step(1).min(1).max(100).default(8).i18n(bilingual("Most results one search may return; money and context both grow with it.", "一次搜索最多返回几条结果，条数越多越贵也越占上下文")),
		/** Longest text one hit or page may contribute, in characters. */
		maxCharacters: z.number().step(1).min(200).default(6e3).i18n(bilingual("Longest text one hit or page may contribute, in characters.", "每条结果或每个页面最多摘多少字符")),
		/** How long one search or fetch may take, in milliseconds. */
		timeoutMs: z.number().step(1).min(1e3).default(6e4).i18n(bilingual("How long one search or fetch may take, in milliseconds.", "一次搜索或抓取最多等多久，单位毫秒"))
	}).volatile().i18n(bilingual("The web-search setting: whether the tools are mounted, the group they bill to, and the budgets behind a call.", "联网搜索：开关、账单分组，以及一次调用的预算")),
	/** Stencil Spotlight extraction tool (`spotlight`) configuration. */
	spotlight: z.object({
		enabled: z.boolean().default(false).i18n(bilingual("Whether the spotlight tool and its system-prompt guidance are mounted for this profile.", "是否为这个配置挂上 spotlight 工具及使用引导提示词")),
		showVisualization: z.boolean().default(true).i18n(bilingual("Whether to show the Spotlight Right-Sidebar visualization panel.", "是否在右侧栏显示 Spotlight 分数与采用行可视化")),
		model: z.string().default(SPOTLIGHT_DEFAULT_MODEL).i18n(bilingual("Spotlight model name (defaults to Whiskers).", "Spotlight 模型名称（默认 Whiskers）")),
		group: z.string().default("").i18n(bilingual("Group to bill Spotlight calls to; empty picks the first group offering the model.", "Spotlight 计费分组，留空使用首个可用分组")),
		thinking: z.union([
			z.const("low"),
			z.const("med"),
			z.const("high"),
			z.const("max"),
			z.const("medium")
		]).default("med").i18n(bilingual("Spotlight reasoning effort (low / med / high / max).", "Spotlight 思考强度（low / med / high / max）")),
		budgetChars: z.number().step(100).min(400).max(2e4).default(3e3).i18n(bilingual("Default visible character budget for spotlight excerpts (OMP default: 3000).", "spotlight 返回片段的默认字符预算（OMP 默认 3000）")),
		minChars: z.number().step(1).min(0).default(0).i18n(bilingual("Legacy unused field kept for profile compatibility.", "兼容旧配置的保留字段")),
		timeoutMs: z.number().step(1).min(1e3).default(8e3).i18n(bilingual("Maximum time in milliseconds to wait for Spotlight before lexical fallback.", "Spotlight 单次超时时间（毫秒），超时自动降级")),
		threshold: z.number().min(0).max(1).default(.55).i18n(bilingual("Legacy unused field kept for profile compatibility.", "兼容旧配置的保留字段"))
	}).volatile().i18n(bilingual("Spotlight extraction tool settings.", "Spotlight 聚焦提取工具设置"))
});
/** Required services: the LLM registry the adapter mounts into. */
const inject = ["llm"];
/**
* Register the account, the provider route, and the settings-page routes.
* @param ctx - host context.
* @param config - resolved plugin configuration.
*/
function apply(ctx, config) {
	if (!isCredentialRefName(config.apiKeyEnv)) throw LlmError.fromFailure({
		message: `neartoken: apiKeyEnv "${config.apiKeyEnv}" is not a credential reference name`,
		code: "CONFIG_REFERENCE_INVALID"
	});
	const resolveApiKey = async () => {
		const credentials = ctx.get("credentials");
		const value = (credentials === void 0 ? void 0 : await credentials.resolve(credentialRef(config.apiKeyEnv)))?.value ?? process.env[config.apiKeyEnv];
		if (typeof value !== "string" || value.length === 0) throw new LlmError(`neartoken: no API key for provider route "${PROVIDER}"; connect NearToken on the settings page (it stores ${config.apiKeyEnv} through the credentials service), or export that variable in the launching environment`, "MISSING_CREDENTIAL");
		return value;
	};
	const relayBaseURL$1 = () => {
		const custom = config.customEndpoint.get();
		return relayBaseURL(config.baseURL, config.directLink.get(), config.directEndpoint, custom.enabled ? custom.url : "");
	};
	const resolvePrivacyKey = async () => {
		const credentials = ctx.get("credentials");
		if (credentials === void 0) {
			ctx.logger.warn(`neartoken: no credentials service, so ${PRIVACY_KEY_REF} cannot be stored; masking uses a per-process key`);
			return randomBytes(32).toString("hex");
		}
		const stored = (await credentials.resolve(credentialRef(PRIVACY_KEY_REF)))?.value;
		if (typeof stored === "string" && stored.length >= 16) return stored;
		const created = randomBytes(32).toString("hex");
		await credentials.set(credentialRef(PRIVACY_KEY_REF), created);
		return created;
	};
	const privacy = new PrivacyService({
		settings: () => config.privacy.get(),
		key: resolvePrivacyKey
	});
	ctx.inject(["systemPrompt"], (promptCtx) => {
		promptCtx.effect(() => promptCtx.systemPrompt.section({
			name: "neartoken:privacy-placeholders",
			order: 100,
			text: () => privacy.enabled() ? PRIVACY_NOTICE : "",
			interpolate: false
		}), "neartoken: privacy placeholder notice");
	});
	/** The profile home the per-conversation tables live under, when exposed. */
	const profileHome = () => {
		const profile = ctx.get("profileContext");
		return typeof profile?.home === "string" ? profile.home : void 0;
	};
	const preferences = new NearTokenSessionPreferences({
		home: profileHome,
		logger: { warn: (message, error) => {
			ctx.logger.warn(message, error);
		} }
	});
	const tiers = new NearTokenSessionPreferences({
		home: profileHome,
		file: "neartoken-service-tiers.json",
		logger: { warn: (message, error) => {
			ctx.logger.warn(message, error);
		} }
	});
	const parentSessionOf = (id) => {
		const header = ctx.get("sessions")?.get?.(id)?.header;
		return header?.origin === "subagent" ? header.parentSession : void 0;
	};
	const lineageOf = (session) => sessionLineageOf(session, parentSessionOf);
	let billing;
	const provider = new NearTokenProvider(ctx, {
		provider: PROVIDER,
		displayName: DISPLAY_NAME,
		settingsNs: SETTINGS_NS,
		baseURL: () => config.baseURL,
		relayBaseURL: relayBaseURL$1,
		apiKey: resolveApiKey,
		enabled: () => config.enabledModels.get(),
		catalogTtlMs: () => config.catalogTtlMs,
		defaultContextWindow: () => config.defaultContextWindow,
		modelOverride: (model) => {
			const base = config.modelOverrides[model];
			const page = config.modelMeta.get()[model];
			if (base === void 0 && page === void 0) return void 0;
			return {
				...base,
				...page
			};
		},
		attachments: () => ctx.get("attachments"),
		imagePolicy: () => ({
			maxEdge: config.imageMaxEdge,
			maxBytes: config.imageMaxBytes
		}),
		antiDegrade: () => config.antiDegrade.get(),
		billing: () => billing,
		privacy: () => privacy,
		groups: () => preferences,
		preferredGroups: () => config.preferredGroups.get(),
		serviceTiers: () => tiers,
		parentSession: parentSessionOf
	});
	const whitelist = new NearTokenWhitelist({
		enabled: () => config.enabledModels.get(),
		meta: () => config.modelMeta.get(),
		routes: () => provider.fullCatalog(),
		entryId: SETTINGS_NS,
		settings: () => ctx.get("settings")
	});
	const images = new NearTokenImageClient({
		baseURL: relayBaseURL$1,
		apiKey: resolveApiKey,
		routes: async () => await provider.fullCatalog(),
		timeoutMs: () => config.imageTimeoutMs,
		billing: () => billing
	});
	const imageSettings = new NearTokenImageSettings({
		stored: () => config.imageGeneration.get(),
		catalog: async () => imageCatalog(await provider.fullCatalog()),
		entryId: SETTINGS_NS,
		settings: () => ctx.get("settings")
	});
	/** The stored whitelist, and the route re-announced so every model list refetches. */
	const saveModels = async (enabled, meta) => {
		await whitelist.save(enabled, meta);
		provider.refresh();
	};
	/** The endpoint switches, as both surfaces read them. */
	const link = () => ({
		direct: config.directLink.get(),
		baseURL: config.baseURL,
		directBaseURL: config.directEndpoint,
		custom: config.customEndpoint.get().enabled,
		customBaseURL: config.customEndpoint.get().url,
		customSwitch: config.seatCustomSwitch.get()
	});
	const saveLink = async (patch) => {
		const settings = ctx.get("settings");
		if (settings === void 0) throw new Error("neartoken: the endpoint switches need the settings service");
		const update = {};
		if (patch.direct !== void 0) update.directLink = patch.direct;
		if (patch.customSwitch !== void 0) update.seatCustomSwitch = patch.customSwitch;
		if (patch.custom !== void 0 || patch.endpoint !== void 0) {
			const stored = config.customEndpoint.get();
			const next = {
				enabled: patch.custom ?? stored.enabled,
				url: (patch.endpoint ?? stored.url).trim()
			};
			if (next.enabled && next.url === "") throw new Error("自定义端点地址还没填，请先在 NearToken 设置页填写地址");
			update.customEndpoint = next;
		}
		await settings.update(SETTINGS_NS, update);
	};
	/**
	* Persist one model's preferred group reference (`"#3"`) in the profile config
	* so future conversations selecting that model start on the user's choice.
	* @param model - the bare model name.
	* @param groupRef - NearToken's stable ASCII reference for the picked group.
	*/
	const savePreferredGroup = async (model, groupRef) => {
		if (groupRef === void 0 || groupRef === "") return;
		const settings = ctx.get("settings");
		if (settings === void 0) {
			ctx.logger.warn("neartoken: preferredGroups needs the settings service to persist");
			return;
		}
		const stored = config.preferredGroups.get();
		if (stored[model] === groupRef) return;
		await settings.update(SETTINGS_NS, { preferredGroups: {
			...stored,
			[model]: groupRef
		} });
	};
	/**
	* The group one conversation routes through, with every group the model
	* offers. The model menu draws its whole group level from this one answer,
	* and the request path reads the same store, so a menu never shows a group
	* the next request would not reach.
	* @param session - the conversation the menu belongs to.
	* @param model - the bare model name, or an id that still names a group.
	* @returns the choice, the catalog's fallback, and every group offering it.
	*/
	const groupState = async (session, model) => {
		const bare = decodeRoute(model).model;
		const offerings = (await provider.catalog()).filter((route) => route.model === bare);
		const { groups, ratios } = groupOffers(offerings);
		const match = resolvePreferredOffering(offerings, resolveLineageChoice(lineageOf(session), (id) => preferences.peekChoice(id)), config.preferredGroups.get()[bare]);
		return {
			session,
			model: bare,
			group: match?.route.group ?? "",
			chosen: match !== void 0 && match.reason !== "first",
			groups,
			ratios
		};
	};
	/**
	* Store one conversation's group choice, and update the model's preferred ref
	* unless this call is an automatic migration (`remember: false`).
	* @param patch - the conversation, the model, the group, and whether to remember it.
	* @returns the refusal message, or nothing once the choice was stored.
	*/
	const saveGroup = async (patch) => {
		const bare = decodeRoute(patch.model).model;
		const picked = (await provider.catalog()).filter((route) => route.model === bare).find((route) => route.group === patch.group);
		if (picked === void 0) return { message: `${patch.model} 没有「${patch.group}」这个分组` };
		await preferences.set(patch.session, patch.group, picked.groupRef);
		if (patch.remember !== false) await savePreferredGroup(bare, picked.groupRef);
	};
	/**
	* The service tier one conversation asks the site for on a GPT model.
	* @param session - the conversation the menu belongs to.
	* @param model - the bare model name, or an id that still names a group.
	* @returns the choice in use, and whether the conversation made it.
	*/
	const serviceTierState = async (session, model) => {
		const bare = decodeRoute(model).model;
		const stored = resolveLineageChoice(lineageOf(session), (id) => tiers.peek(id));
		const usable = isGptModel(bare) && isServiceTier(stored);
		return {
			session,
			model: bare,
			tier: usable && stored !== void 0 ? stored : "default",
			chosen: usable && stored !== void 0 && stored !== "default"
		};
	};
	/**
	* Store one conversation's service tier.
	* @param patch - the conversation, the model, and the tier to ask for.
	* @returns the refusal message, or nothing once the choice was stored.
	*/
	const saveServiceTier = async (patch) => {
		const bare = decodeRoute(patch.model).model;
		if (!isGptModel(bare)) return { message: `${bare} 不是 GPT 模型，没有服务等级` };
		if (patch.tier === "default") {
			await tiers.clear(patch.session);
			return;
		}
		await tiers.set(patch.session, patch.tier);
	};
	/** The masking switch, its buckets, and what one conversation sent masked. */
	const privacyState = (sessionId) => {
		const stored = config.privacy.get();
		const report = privacy.report(sessionId);
		return {
			enabled: stored.enabled,
			secrets: stored.secrets,
			personal: stored.personal,
			paths: stored.paths,
			words: stored.words,
			allow: stored.allow,
			total: report.total,
			byKind: report.byKind
		};
	};
	const savePrivacy = async (patch) => {
		const settings = ctx.get("settings");
		if (settings === void 0) throw new Error("neartoken: the masking switch needs the settings service");
		const stored = config.privacy.get();
		await settings.update(SETTINGS_NS, { privacy: {
			enabled: patch.enabled ?? stored.enabled,
			secrets: patch.secrets ?? stored.secrets,
			personal: patch.personal ?? stored.personal,
			paths: patch.paths ?? stored.paths,
			words: patch.words ?? stored.words,
			allow: patch.allow ?? stored.allow
		} });
	};
	/** The Gemini-4 anti-degradation switch, as both surfaces read it. */
	const guard = () => ({ enabled: config.antiDegrade.get() });
	const saveGuard = async (enabled) => {
		const settings = ctx.get("settings");
		if (settings === void 0) throw new Error("neartoken: the anti-degradation switch needs the settings service");
		await settings.update(SETTINGS_NS, { antiDegrade: enabled });
	};
	let syncImageTool = () => {};
	ctx.inject(["tools", "attachments"], (toolCtx) => {
		let registered;
		const sync = () => {
			if (config.imageGeneration.get().enabled) {
				if (registered !== void 0) return;
				registered = toolCtx.effect(() => registerGenerateImageTool(toolCtx, {
					settings: () => config.imageGeneration.get(),
					client: images,
					timeoutMs: () => config.imageTimeoutMs
				}), "neartoken: generate_image");
				return;
			}
			if (registered === void 0) return;
			registered();
			registered = void 0;
		};
		syncImageTool = sync;
		sync();
	});
	ctx.inject(["tools", "attachments"], (toolCtx) => {
		toolCtx.effect(() => registerReadAudioTool(toolCtx), "neartoken: read_audio");
	});
	const exa = new NearTokenExaClient({
		baseURL: relayBaseURL$1,
		apiKey: resolveApiKey,
		routes: async () => await provider.fullCatalog(),
		timeoutMs: () => config.exaSearch.get().timeoutMs
	});
	ctx.inject(["tools"], (toolCtx) => {
		let registered;
		const syncExa = () => {
			if (config.exaSearch.get().enabled) {
				if (registered !== void 0) return;
				registered = toolCtx.effect(() => registerExaTools(toolCtx, {
					settings: () => config.exaSearch.get(),
					client: exa,
					timeoutMs: () => config.exaSearch.get().timeoutMs
				}), "neartoken: exa_search and exa_fetch");
				return;
			}
			if (registered === void 0) return;
			registered();
			registered = void 0;
		};
		syncExa();
	});
	const spotlightTraces = new SpotlightTraceStore();
	const spotlightClient = new NearTokenSpotlightClient({
		baseURL: relayBaseURL$1,
		apiKey: resolveApiKey,
		routes: async () => await provider.fullCatalog(),
		timeoutMs: () => config.spotlight.get().timeoutMs
	});
	const readSpotlightSettings = () => {
		const raw = config.spotlight.get();
		return {
			...raw,
			thinking: normalizeSpotlightThinking(raw.thinking) ?? "med",
			budgetChars: typeof raw.budgetChars === "number" && Number.isFinite(raw.budgetChars) && raw.budgetChars >= 400 ? Math.trunc(raw.budgetChars) : 3e3
		};
	};
	let syncSpotlightTool = () => {};
	ctx.inject(["tools"], (toolCtx) => {
		let registered;
		const sync = () => {
			if (readSpotlightSettings().enabled) {
				if (registered !== void 0) return;
				registered = toolCtx.effect(() => registerSpotlightTool(toolCtx, {
					settings: readSpotlightSettings,
					client: spotlightClient,
					traces: spotlightTraces
				}), "neartoken: spotlight");
				return;
			}
			if (registered === void 0) return;
			registered();
			registered = void 0;
		};
		syncSpotlightTool = sync;
		sync();
	});
	const spotlightState = async () => {
		const current = readSpotlightSettings();
		const routes = await provider.fullCatalog().catch(() => []);
		return {
			...current,
			models: spotlightCatalogModels(routes)
		};
	};
	const saveSpotlight = async (patch) => {
		const settings = ctx.get("settings");
		if (settings === void 0) throw new Error("neartoken: spotlight settings need the settings service");
		const current = readSpotlightSettings();
		await settings.update(SETTINGS_NS, { spotlight: {
			enabled: patch.enabled ?? current.enabled,
			showVisualization: patch.showVisualization ?? current.showVisualization,
			model: patch.model ?? current.model,
			group: patch.group ?? current.group,
			thinking: normalizeSpotlightThinking(patch.thinking) ?? current.thinking,
			budgetChars: patch.budgetChars ?? current.budgetChars,
			minChars: patch.minChars ?? current.minChars,
			timeoutMs: patch.timeoutMs ?? current.timeoutMs
		} });
		syncSpotlightTool();
	};
	const account = new NearTokenAccount(ctx, {
		baseURL: () => config.baseURL,
		apiKeyRef: () => config.apiKeyEnv
	}, () => {
		billing?.reset();
		provider.mount();
	});
	const receipts = new ReceiptBatcher({
		batch: (key, ids) => account.receipts(key, ids),
		single: (key, id) => account.receipt(key, id)
	});
	billing = new SessionBilling(ctx, {
		baseURL: () => config.baseURL,
		readKey: () => account.storedKey(),
		fetchReceipt: (key, requestId) => receipts.request(key, requestId),
		noteRemaining: (remaining) => {
			account.noteRemaining(remaining);
		},
		formatCost: (quota) => account.formatCost(quota),
		balance: () => account.balance
	});
	account.startWalletRefresh();
	const sync = () => {
		account.configured().then((configured) => {
			if (configured) provider.mount();
			else provider.unmount();
		}, (error) => {
			ctx.logger.warn("neartoken: could not read the stored API key", error);
		});
	};
	sync();
	ctx.inject(["credentials"], () => {
		sync();
	});
	ctx.inject(["webServer"], (webCtx) => {
		registerNearTokenRoutes(webCtx, {
			account,
			onDisconnect: () => {
				billing?.reset();
				provider.unmount();
			},
			billing: (query) => billing.view(query),
			openInBrowser: openInSystemBrowser,
			models: () => whitelist.state(),
			saveModels,
			usage: (range) => account.usage(range),
			topupInfo: () => account.topupInfo(),
			createTopup: (amount, paymentMethod) => account.createTopup(amount, paymentMethod),
			baseURL: () => config.baseURL,
			link,
			saveLink,
			guard,
			saveGuard,
			group: groupState,
			saveGroup,
			serviceTier: serviceTierState,
			saveServiceTier,
			privacy: (sessionId) => privacyState(sessionId),
			savePrivacy,
			images: () => imageSettings.state(),
			saveImages: async (body) => {
				const patch = parseImagePatch(body, (await imageSettings.state()).models);
				if (patch === void 0) return { message: "图像模型或分组不在站点当前的图像清单里" };
				await imageSettings.save(patch);
				syncImageTool();
			},
			spotlight: spotlightState,
			saveSpotlight,
			probeSpotlight: (model, group) => spotlightClient.probe(model ?? config.spotlight.get().model, group ?? config.spotlight.get().group, true),
			spotlightTrace: (callId) => spotlightTraces.get(callId),
			spotlightRecentTraces: (sessionId, afterSeq) => spotlightTraces.recentSummaries(100, sessionId, afterSeq),
			spotlightTraceVersion: (sessionId) => spotlightTraces.versionFor(sessionId)
		});
	});
	let sessions;
	ctx.inject(["sessionController"], (sessionCtx) => {
		sessions = sessionCtx.sessionController;
	});
	registerDshGo(ctx, {
		account,
		catalog: () => provider.catalog(),
		link,
		saveLink,
		guard,
		saveGuard,
		preferredGroups: () => config.preferredGroups.get(),
		saveGroup: async (sessionId, model, group, remember = true) => {
			if (sessionId === void 0) return;
			const bare = decodeRoute(model).model;
			const picked = (await provider.catalog()).find((route) => route.model === bare && route.group === group);
			await preferences.set(sessionId, group, picked?.groupRef);
			if (remember) await savePreferredGroup(bare, picked?.groupRef);
		},
		selectModel: async (sessionId, selection) => {
			if (sessionId === void 0) throw new Error("neartoken: 请在对话里打开模型面板后再切换模型");
			const controller = sessions;
			if (controller === void 0) throw new Error("neartoken: 当前 Host 没有 sessionController 服务，无法切换会话模型");
			await controller.selectModel({
				sessionId,
				provider: PROVIDER,
				model: selection.model,
				...selection.reasoningEffort === void 0 ? {} : { reasoningEffort: selection.reasoningEffort }
			});
		}
	});
	ctx.inject(["settings"], () => {
		const settings = ctx.get("settings");
		if (settings === void 0) return;
		ctx.effect(() => settings.configure({ auto: false }, ctx.fiber));
	});
}
//#endregion
export { Config, apply, inject };
