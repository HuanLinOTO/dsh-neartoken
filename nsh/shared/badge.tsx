import type { SlotComponent } from "@dsh-nsh/extensions";
import type { Controller } from "./controller";

export const ProviderBadge: SlotComponent = (p) => {
  const {
    t,
    ui: { Badge },
    connected,
    pending,
  } = p.state as Controller;
  return (
    <If when={connected() !== undefined}>
      <Badge
        label={
          pending()
            ? t("等待授权", "Waiting")
            : connected()
              ? t("已登录", "Signed in")
              : t("未登录", "Signed out")
        }
        tone={connected() ? "up" : "neutral"}
      />
    </If>
  );
};
