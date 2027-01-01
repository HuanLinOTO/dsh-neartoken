import { platform } from "nsh";
import type { ExtensionContext } from "@dsh-nsh/extensions";
import { nearTokenProvider } from "./meta";
import { controller as nearController } from "./shared/controller";
import { ProviderBadge } from "./shared/badge";
import { GroupEntry, GroupPane, NearTokenDetails } from "./app";
import { terminal as nearTerminal } from "./tui";

export const inject = {
  services: ["slots", "providers", "modelDirectories"],
};

export function apply(ctx: ExtensionContext) {
  const state = nearController(ctx);
  const bind = () => ({ state });
  ctx.slots.register(
    {
      name: "settings.models.provider-card",
      key: nearTokenProvider,
      provider: state.provider,
      inject: bind,
    },
    ProviderBadge,
  );
  if (platform.idiom === "terminal") {
    nearTerminal(ctx, state);
  } else {
    ctx.slots.register(
      { name: "settings.models.provider-detail", key: nearTokenProvider, inject: bind },
      NearTokenDetails,
    );
    ctx.slots.register(
      { name: "conversation.input.model.options", id: "neartoken-group", order: -20, inject: bind },
      GroupEntry,
    );
    ctx.slots.register(
      { name: "conversation.input.model.pane", key: "neartoken-group", inject: bind },
      GroupPane,
    );
  }
  state.start();
}
