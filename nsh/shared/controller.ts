import { computed, signal } from "nsh";
import type {
  ExtensionContext,
  ProviderModelOption,
  ProviderRegistration,
} from "@dsh-nsh/extensions";
import type {
  Grant,
  Group,
  Images,
  Link,
  LinkPatch,
  Models,
  Spotlight,
  SpotlightPatch,
  SpotlightProbe,
  Status,
  Usage,
  WindowName,
} from "./protocol";
import { nearToken, nearTokenProvider } from "../meta";
import { capability } from "./capability";
import { decodeRoute } from "../../src/host/route-id";

const pendingInterval = 1500;
const connectedInterval = 300_000;
// Match the DSH HTTP timeout. The Host can try both account and public pricing.
const readDeadline = 60_000;

export type Controller = ReturnType<typeof controller>;
export function controller(ctx: ExtensionContext) {
  const { store, ui } = ctx;
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const device = store.deviceScope();
  let disposed = false;
  const active = () =>
    !disposed && ctx.isActive() && store.engineReady() && store.deviceScope() === device;
  const reads = new Set<() => void>();
  async function read<T>(path: string, query?: Record<string, string>) {
    // Pricing is shared by the Host's model, image and Spotlight reads. Bound
    // the UI wait without replaying writes or accepting a late GET result.
    let cancel!: () => void;
    let timeout!: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () => reject(Error(t("读取超时，请重试。", "Read timed out. Try again."))),
        readDeadline,
      );
      cancel = () => reject(Error("Extension disposed"));
    });
    reads.add(cancel);
    try {
      return await Promise.race([
        ctx.request<T>(
          "/neartoken/" + path,
          path === "refresh" ? { method: "POST", body: {} } : { method: "GET", query },
        ),
        deadline,
      ]);
    } finally {
      reads.delete(cancel);
      clearTimeout(timeout);
    }
  }
  const post = <T>(path: string, body: unknown = {}) =>
    ctx.request<T>("/neartoken/" + path, { method: "POST", body });
  const refreshCatalog = () =>
    ctx.services.providers?.refresh().catch((error) => {
      if (active()) store.showNotice("NearToken", String(error), "error");
    });

  // Each card settles independently. Disconnecting invalidates inflight reads and writes.
  function resource<T>(path: string, load: () => Promise<T> = () => read<T>(path)) {
    const value = signal<T | undefined>(undefined);
    const busy = signal(false);
    const error = signal("");
    let revision = 0;
    function invalidate() {
      revision++;
      busy.set(false);
      error.set("");
    }
    function clear() {
      invalidate();
      value.set(undefined);
    }
    async function run(request = load) {
      if (!active() || busy()) return;
      const ticket = ++revision;
      const current = () => ticket === revision && active();
      busy.set(true);
      error.set("");
      try {
        const result = await request();
        if (result == null) throw Error(t("服务未返回数据。", "The service returned no data."));
        if (current()) {
          value.set(result);
          return result;
        }
      } catch (reason) {
        if (current()) error.set(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (current()) busy.set(false);
      }
    }
    function save(patch: unknown) {
      const ticket = revision + 1;
      return run(async () => {
        await post(path, patch);
        if (revision !== ticket || !active()) throw Error("Request expired");
        return load();
      });
    }
    return { value, busy, error, run, save, clear, invalidate };
  }
  const invalidData = () => Error(t("服务返回的数据无效。", "The service returned invalid data."));
  const account = resource<Status>("status");
  const link = resource<Link>("link", async () => {
    const data = await read<Link>("link");
    if (!data?.baseURL || !data.directBaseURL) throw invalidData();
    return data;
  });
  const images = resource<Images>("images", async () => {
    const data = await read<Images>("images");
    if (!Array.isArray(data?.models) || !data.selection) throw invalidData();
    return data;
  });
  const spotlight = resource<Spotlight>("spotlight", async () => {
    const data = await read<Spotlight>("spotlight");
    if (!Array.isArray(data?.models)) throw invalidData();
    return data;
  });
  const probe = resource<SpotlightProbe>("spotlight/probe");
  const models = resource<Models>("models", async () => {
    const data = await read<Models>("models");
    if (
      !Array.isArray(data?.models) ||
      !Array.isArray(data.enabled) ||
      (data.embeddings !== undefined && !Array.isArray(data.embeddings))
    ) throw invalidData();
    return data;
  });
  async function refreshModels() {
    await models.run();
  }
  const range = signal<WindowName>("day");
  const usage = resource<Usage>("usage", async () => {
    const data = await read<Usage>("usage", { range: range() });
    if (data?.available === false && data.reason === "unreachable")
      throw Error(t("暂时无法读取用量。", "Usage could not be loaded."));
    if (
      typeof data?.available !== "boolean" ||
      (data.available && (!Array.isArray(data.models) || !Array.isArray(data.buckets)))
    )
      throw invalidData();
    return data;
  });
  const group = resource<Group>("group");
  const pending = () => account.value()?.pending;
  // The Host stores the key before it finishes the grant and mounts the
  // adapter. A status can have both configured and pending in that window.
  const connected = computed(() => account.value()?.configured && !pending());
  const authorizing = signal(false);
  const refreshing = signal(false);
  const disconnecting = signal(false);
  const openingError = signal("");
  let checking = false;
  let authRevision = 0;
  function signInError(message: string) {
    return message.includes("/api/dsh/device/token could not be reached")
      ? t(
          "授权时网络中断，请检查网络后重新登录。",
          "Authorization was interrupted. Check your connection and sign in again.",
        )
      : message;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const details = [models, images, spotlight, usage];
  function stop() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  ctx.effect(() => () => {
    disposed = true;
    stop();
    for (const cancel of reads) cancel();
    for (const field of [account, link, probe, group, ...details]) field.clear();
  });

  async function authorize(
    action: "status" | "refresh" | "authorize" | "logout" | "cancel" = "status",
  ) {
    if (!active()) return;
    if (account.busy()) {
      if (action === "status" || !checking) return;
      // A background status request must not block Cancel or Disconnect.
      account.invalidate();
    }
    stop();
    const attempt = ++authRevision;
    checking = action === "status" || action === "refresh";
    if (!checking) openingError.set("");
    authorizing.set(action === "authorize");
    refreshing.set(action === "refresh");
    disconnecting.set(action === "logout");
    const previous = connected();
    const previousSite = account.value()?.baseURL;
    const next = await account.run(async () => {
      if (action === "authorize") {
        const outcome = await post<Grant>("authorize");
        if (outcome.status === "failed") throw Error(signInError(outcome.message));
        if (!outcome.pending?.userCode) throw invalidData();
        return {
          baseURL: account.value()?.baseURL ?? "",
          configured: false,
          pending: outcome.pending,
        };
      }
      if (action === "cancel" || action === "logout") {
        await post(action);
        return { baseURL: account.value()?.baseURL ?? "", configured: false };
      }
      const status = await read<Status>(action);
      if (typeof status?.configured !== "boolean")
        throw Error(t("登录状态无效。", "Invalid sign-in status."));
      return status.error ? { ...status, error: signInError(status.error) } : status;
    });
    if (!active() || attempt !== authRevision) return;
    authorizing.set(false);
    refreshing.set(false);
    disconnecting.set(false);
    if (pending() && pending()!.expiresAt <= Date.now()) {
      account.value.set({
        ...account.value()!,
        pending: undefined,
        error: t("授权已过期，请重新登录。", "Authorization expired. Sign in again."),
      });
    }
    // The Host owns device/token polling. Only read its state; a terminal
    // failure clears pending and requires an explicit new authorization.
    if (pending() || connected())
      timer = setTimeout(() => void authorize(), pending() ? pendingInterval : connectedInterval);
    if (!next) return;
    if (!connected() || previousSite !== next.baseURL) {
      for (const field of [...details, probe, group]) field.clear();
      if (previous) void refreshCatalog();
      if (!connected()) return;
    }
    if (previous && previousSite === next.baseURL) return;
    reloadDetails();
  }
  function refresh() {
    if (!active() || !connected() || refreshing() || disconnecting()) return;
    void authorize("refresh");
    void link.run();
    reloadDetails();
  }
  function reloadDetails() {
    for (const field of [images, spotlight, usage]) void field.run();
    // A restored login can mount after the first Host catalog was cached.
    // Let pricing warm up before asking DSH for its actual routable models.
    if (!models.busy())
      void refreshModels().then(() => {
        if (active() && connected() && !disconnecting()) void refreshCatalog();
      });
  }
  async function open() {
    const attempt = pending();
    if (!attempt || !active()) return;
    openingError.set("");
    try {
      await post("open");
    } catch (error) {
      if (active() && pending()?.userCode === attempt.userCode) openingError.set(String(error));
    }
  }
  function overview(next: WindowName) {
    if (usage.busy()) return;
    range.set(next);
    const previous = usage.value();
    if (previous?.available && previous.range !== next) usage.clear();
    void usage.run();
  }
  const catalog = computed((): ProviderModelOption[] => {
    const state = models.value();
    if (!state) return [];
    const enabled = new Set(state.enabled);
    const pictures = new Set(images.value()?.models.map((item) => item.model));
    const available = new Set(state.models.map((item) => item.model));
    const host = state.models.map((item) => {
      const meta = { ...item, ...state.meta?.[item.model] };
      const { input, contextWindow, maxTokens } = meta;
      return {
        id: item.model,
        name: item.model,
        billingGroups: item.groups,
        capability: capability(item.model, pictures.has(item.model)),
        input,
        contextWindow,
        maxTokens,
        enabled: !enabled.size || enabled.has(item.model),
      };
    });
    const vectors = (state.embeddings ?? [])
      .filter((row) => !available.has(row.model))
      .map(({ model, input, contextWindow, maxTokens }): ProviderModelOption => ({
        id: model,
        name: model,
        capability: "embedding",
        readOnly: true,
        enabled: false,
        input,
        contextWindow,
        maxTokens,
      }));
    return [...host, ...vectors];
  });
  async function saveModels(rows: readonly ProviderModelOption[]) {
    const selected = new Map(
      rows.filter((row) => !row.readOnly).map((row) => [row.id, row.enabled]),
    );
    const host = models.value()?.models;
    if (!host || !connected()) return;
    const enabled = host.filter((row) => selected.get(row.model)).map((row) => row.model);
    // On this host an empty list means all models, including future discoveries.
    if (!enabled.length) {
      models.error.set(t("请至少保留一个模型。", "Keep at least one model enabled."));
      return;
    }
    await models.save({ enabled: enabled.length === host.length ? [] : enabled });
  }
  const provider: ProviderRegistration = {
    name: "NearToken",
    get description() {
      return t(nearToken.description.zh, nearToken.description.en);
    },
    settingsNs: nearToken.hostRowId,
    icon: nearTokenProvider,
    defaultEnabled: true,
    capabilities: ["chat", "image"],
    configured: connected,
    resolveModel(routeId) {
      const id = decodeRoute(routeId).model;
      return {
        id,
        capability: capability(id, !!images.value()?.models.some((m) => m.model === id)),
      };
    },
    models: catalog,
    currentBillingGroup({ sessionId, model }) {
      const current = group.value();
      if (active() && connected() && current?.session === sessionId && current.model === model)
        return current.group;
    },
    async selectBillingGroup({ sessionId, model, group: name }) {
      const entry = models.value()?.models.find((item) => item.model === model);
      if (!active() || !connected() || !entry?.groups?.some((item) => item.group === name))
        throw invalidData();
      // The host replays a draft choice with the new session ID before its first send.
      if (sessionId === null) return;
      await saveGroup({ session: sessionId, model }, name);
    },
    modelsBusy: models.busy,
    modelsError: models.error,
    saveModels,
    refreshModels,
  };
  const route = () => {
    if (!active() || !connected()) return;
    const session = store.activeSessionId();
    if (!session) return;
    const snapshot = ctx.services.modelDirectories?.directoryFor(session).store.getSnapshot();
    if (!snapshot?.routable) return;
    const current = snapshot.current;
    if (current?.provider === nearTokenProvider && current.model)
      return { session, model: decodeRoute(current.model).model };
  };
  function loadGroup() {
    const selected = route();
    if (!selected) return group.clear();
    const current = group.value();
    if (current?.session === selected.session && current.model === selected.model) return;
    group.clear();
    void group.run(() => read("group", selected));
  }
  async function saveGroup(selected: { session: string; model: string }, name: string) {
    const previous = group.value();
    if (previous?.session === selected.session && previous.model === selected.model) {
      const result = await group.run(async () => {
        await post("group", { ...selected, group: name });
        return { ...previous, group: name, chosen: true };
      });
      if (!result) throw Error(group.error() || t("无法切换分组。", "Could not switch group."));
      return;
    }
    const site = account.value()?.baseURL;
    await post("group", { ...selected, group: name });
    if (!active() || !connected() || site !== account.value()?.baseURL) throw invalidData();
    // An in-flight read can still describe the choice before this write.
    const current = route();
    if (current?.session === selected.session && current.model === selected.model) {
      group.clear();
      loadGroup();
    }
  }
  async function selectGroup(name: string) {
    const selected = route();
    const previous = group.value();
    if (!selected || selected.session !== previous?.session || selected.model !== previous.model)
      return;
    try {
      await saveGroup(selected, name);
      return selected.session === route()?.session && selected.model === route()?.model;
    } catch {
      return false;
    }
  }
  function saveLink(patch: LinkPatch) {
    return link.save(patch);
  }
  function saveSpotlight(patch: SpotlightPatch) {
    probe.clear();
    return spotlight.run(() => post<Spotlight>("spotlight", patch));
  }
  function testSpotlight() {
    const state = spotlight.value();
    if (state)
      return probe.run(() => post("spotlight/probe", { model: state.model, group: state.group }));
  }
  function saveImages(enabled: boolean, selection: Record<string, string>) {
    return images.save({ enabled, models: selection });
  }
  function start() {
    void authorize();
    void link.run();
  }
  return {
    ui,
    t,
    active,
    start,
    account,
    connected,
    authorizing,
    refreshing,
    disconnecting,
    refresh,
    openingError,
    pending,
    authorize,
    open,
    link,
    saveLink,
    overview,
    usage,
    range,
    images,
    saveImages,
    spotlight,
    saveSpotlight,
    testSpotlight,
    probe,
    models,
    provider,
    catalog,
    refreshModels,
    saveModels,
    group,
    route,
    loadGroup,
    selectGroup,
    refreshCatalog,
  };
}
