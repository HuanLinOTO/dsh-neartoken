import type { ExtensionContext, TuiOverlayChoice } from "@dsh-nsh/extensions";
import type { Controller } from "../shared/controller";
import { nearToken, nearTokenProvider } from "../meta";

export function terminal(ctx: ExtensionContext, s: Controller) {
  const id = "plugin:neartoken";
  ctx.commands.register({
    name: nearTokenProvider,
    meta: nearToken,
    overlay: id,
    start() {
      s.start();
      s.loadGroup();
    },
  });
  ctx.tui.register({
    meta: nearToken,
    mountPoints: [],
    overlay: { id, drafts: true, choices: () => choices(s) },
  });
}

export function choices(s: Controller): TuiOverlayChoice[] {
  const { t } = s;
  const rows: TuiOverlayChoice[] = [];
  const add = (label: string, run?: () => void, confirm = false) =>
    rows.push({ label, run, confirm });
  const toggle = (label: string, on: boolean, run: () => void) =>
    add((on ? "● " : "○ ") + label, run);
  const auth = s.account.value();
  if (auth?.pending) {
    add(auth.pending.userCode + " · " + auth.pending.verificationUri, () => void s.open());
    add(t("取消授权", "Cancel sign-in"), () => void s.authorize("cancel"));
  } else if (auth?.configured) {
    const account = auth.account;
    if (account) {
      add(
        [
          account.displayName || account.username,
          t("剩余额度 ", "Remaining ") + account.balance,
          t("已用额度 ", "Used ") + account.used,
        ].join(" · "),
      );
    }
    add(t("断开连接", "Disconnect"), () => void s.authorize("logout"), true);
    if (!s.disconnecting())
      add(
        s.refreshing() ? t("正在刷新…", "Refreshing…") : t("刷新状态", "Refresh status"),
        s.refresh,
      );
  } else if (auth)
    add(t("登录 NearToken", "Sign in to NearToken"), () => void s.authorize("authorize"));
  if (!auth && s.account.error()) add(t("重试", "Retry"), () => void s.authorize());
  if (!auth && s.account.busy()) add(t("正在读取登录状态…", "Loading sign-in status…"));
  for (const message of [
    auth?.error,
    s.account.error(),
    s.openingError(),
    s.probe.error(),
    s.group.error(),
  ]) {
    if (message) add(message);
  }
  for (const [field, label] of [
    [s.link, t("请求端点", "Endpoints")],
    [s.usage, t("用量", "Usage")],
    [s.images, t("图像生成", "Image generation")],
    [s.spotlight, "Spotlight"],
    [s.models, t("模型", "Models")],
  ] as const) {
    if (!field.value() && field.busy()) add(label + t(" · 加载中…", " · Loading…"));
    if (field.error())
      add(
        label + " · " + field.error() + t(" · 重试", " · Retry"),
        () => void (field === s.models ? s.refreshModels() : field.run()),
      );
  }
  const link = s.link.value();
  if (link) {
    toggle(
      link.baseURL,
      !link.custom && !link.direct,
      () => void s.saveLink({ direct: false, custom: false }),
    );
    toggle(
      link.directBaseURL,
      !link.custom && link.direct,
      () => void s.saveLink({ direct: true, custom: false }),
    );
    if (link.customBaseURL)
      toggle(link.customBaseURL, link.custom, () => void s.saveLink({ custom: true }));
  }
  if (!auth?.configured) return rows;
  const usage = s.usage.value();
  if (usage?.available) add(t("消耗 ", "Spent ") + usage.spent + " · " + usage.tokens + " tokens");
  for (const key of ["day", "week", "month"] as const)
    toggle(t({ day: "日", week: "周", month: "月" }[key], key), s.range() === key, () =>
      s.overview(key),
    );
  const groups = s.group.value();
  if (groups && s.route()?.session === groups.session && s.route()?.model === groups.model) {
    for (const group of groups.groups)
      toggle(
        t("分组 · ", "Group · ") + group,
        groups.group === group,
        () => void s.selectGroup(group),
      );
  }
  const images = s.images.value();
  if (images) {
    toggle(
      t("图像生成", "Image generation"),
      images.enabled,
      () => void s.saveImages(!images.enabled, images.selection),
    );
    if (images.enabled)
      for (const item of images.models) {
        for (const { group } of item.groups) {
          const selected = images.selection[item.model] === group;
          toggle(item.model + " · " + group, selected, () => {
            const next = { ...images.selection };
            if (selected) delete next[item.model];
            else next[item.model] = group;
            void s.saveImages(images.enabled, next);
          });
        }
      }
  }
  const spot = s.spotlight.value();
  if (spot) {
    toggle(
      t("Spotlight 聚焦提取", "Spotlight extraction"),
      spot.enabled,
      () => void s.saveSpotlight({ enabled: !spot.enabled }),
    );
    if (spot.enabled) {
      for (const entry of spot.models)
        toggle(
          "Spotlight · " + entry.model,
          entry.model === spot.model,
          () => void s.saveSpotlight({ model: entry.model, group: "" }),
        );
      const model = spot.models.find((item) => item.model === spot.model);
      for (const group of ["", ...(model?.groups ?? [])])
        toggle(
          "Spotlight · " + (group || t("自动", "Auto")),
          spot.group === group,
          () => void s.saveSpotlight({ group }),
        );
      for (const thinking of model?.thinkingLevels ?? [])
        toggle(
          "Spotlight · " + thinking,
          spot.thinking === thinking,
          () => void s.saveSpotlight({ thinking }),
        );
      add(t("测试连接", "Test connection"), () => void s.testSpotlight());
      if (s.probe.value()) add("HTTP " + s.probe.value()!.status);
    }
  }
  if (s.models.value() && !s.catalog().length)
    add(t("暂无可用模型 · 重试", "No models available · Retry"), () => void s.refreshModels());
  for (const item of s.catalog()) {
    if (item.readOnly) {
      add(item.name + t(" · 向量化 · 只读", " · Embedding · Read only"));
      continue;
    }
    toggle(
      t("模型 · ", "Model · ") + item.name + " · " + item.capability,
      item.enabled,
      async () => {
        await s.saveModels(
          s.catalog().map((m) => (m.id === item.id ? { ...m, enabled: !item.enabled } : m)),
        );
        await s.refreshCatalog();
      },
    );
  }
  return rows;
}
