import type { PluginMeta } from "@dsh-nsh/extensions";

export const nearTokenProvider = "neartoken";

export const nearToken = {
  id: "ui-neartoken-provider",
  packageName: "dsh-neartoken",
  hostRowId: "ui-neartoken-provider",
  title: { zh: "NearToken", en: "NearToken" },
  description: {
    zh: "使用 NearToken 账号管理模型、计费分组、图像生成与 Spotlight 聚焦提取。",
    en: "Manage NearToken models, billing groups, image generation and Spotlight extraction.",
  },
  icon: "puzzle",
} as const satisfies PluginMeta;
