import { effect, Scroll, untracked, View } from "nsh";
import type { SlotComponent } from "@dsh-nsh/extensions";
import type { Controller } from "../shared/controller";

export const GroupEntry: SlotComponent = (props) => {
  const s = props.state as Controller;
  const {
    ui: { Button, Toggle, Note },
    t,
  } = s;
  const title = () => t("分组", "Group");
  effect(() => {
    s.route();
    untracked(s.loadGroup);
  });
  return (
    <If when={s.route()?.session && props.sessionId === s.route()?.session}>
      <Button
        testID="near-group"
        variant="ghost"
        disabled={
          props.locked ||
          s.group.busy() ||
          (!s.group.error() && (s.group.value()?.groups.length ?? 0) < 2)
        }
        label={
          s.group.error()
            ? t("重新读取分组", "Retry groups")
            : title() + " · " + (s.group.value()?.group || "…")
        }
        onPress={() =>
          s.group.error()
            ? s.loadGroup()
            : props.openPane?.({ key: "neartoken-group", title: title() })
        }
      />
      <If when={s.link.value()?.customSwitch}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Note text={t("使用自定义端点", "Use custom endpoint")} />
          </View>
          <Toggle
            value={!!s.link.value()?.custom}
            label={t("使用自定义端点", "Use custom endpoint")}
            onChange={async (custom) => {
              if (props.locked || s.link.busy()) return;
              await s.saveLink({ custom });
              if (s.active() && s.link.error()) props.reportFailure?.(s.link.error());
            }}
          />
        </View>
      </If>
    </If>
  );
};

export const GroupPane: SlotComponent = (props) => {
  const s = props.state as Controller;
  const { Button, Note } = s.ui;
  const current = s.group.value;
  async function choose(group: string) {
    if (await s.selectGroup(group)) props.dismiss?.();
    else if (s.active() && s.group.error()) props.reportFailure?.(s.group.error());
  }
  return (
    <Scroll style={{ maxHeight: 260 }}>
      <Each of={current()?.groups ?? []} key={(g) => g}>
        {(g) => (
          <Button
            variant="ghost"
            testID={"near-group-" + g()}
            selected={current()?.group === g()}
            disabled={props.locked || s.group.busy()}
            label={[g(), current()?.ratios[g()]].filter(Boolean).join(" · ")}
            onPress={() => void choose(g())}
          />
        )}
      </Each>
      <If when={s.group.error()}>
        <Note error text={s.group.error()} />
      </If>
    </Scroll>
  );
};
