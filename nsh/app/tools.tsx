import { signal, View } from "nsh";
import { Button as Disclosure } from "nsh/base";
import type { Controller } from "../shared/controller";
import type { Images as ImageSettings } from "../shared/protocol";

type Props = { state: Controller };
export function ResourceStatus(
  props: Props & {
    field: { value(): unknown; error(): string; busy(): boolean; run(): Promise<unknown> };
    id: string;
    loading: string;
  },
) {
  const { state: s, field } = props;
  const { Button, Note, Actions } = s.ui;
  return (
    <If
      when={field.error()}
      else={
        <If when={!field.value() && field.busy()}>
          <Note text={props.loading} />
        </If>
      }
    >
      <Note error text={field.error()} />
      <Actions>
        <Button
          testID={"near-retry-" + props.id}
          size="small"
          variant="ghost"
          label={s.t("重试", "Retry")}
          busy={field.busy()}
          onPress={() => void field.run()}
        />
      </Actions>
    </If>
  );
}
function Header(
  p: Props & { id: string; title: string; note: string; open: boolean; toggle(): void },
) {
  const { Caption } = p.state.ui;
  return (
    <Disclosure
      testID={"near-" + p.id}
      accessibilityLabel={p.title}
      accessibilityState={{ expanded: p.open }}
      onPress={p.toggle}
    >
      <Caption label={p.title} note={p.note + (p.open ? "  ▴" : "  ▾")} />
    </Disclosure>
  );
}
function ToggleRow(
  p: Props & { label: string; value: boolean; onChange: (value: boolean) => void },
) {
  const { Note, Toggle } = p.state.ui;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Note text={p.label} />
      </View>
      <Toggle label={p.label} value={p.value} onChange={p.onChange} />
    </View>
  );
}

export function Endpoint(props: Props) {
  const s = props.state;
  const {
    t,
    ui: { Button, Actions, Field, Card },
  } = s;
  const current = s.link.value;
  const editing = signal(false);
  const address = signal<string | undefined>(undefined);
  const endpoint = () => address() ?? current()?.customBaseURL ?? "";
  async function saveEndpoint() {
    const value = endpoint();
    const saved = await s.saveLink({ custom: true, endpoint: value.trim() });
    if (saved && address() === value) address.set(undefined);
  }
  const host = (url: string) => url.replace(/^https?:[/][/]/, "").split("/")[0];
  function choose(direct: boolean) {
    if (s.link.busy()) return;
    editing.set(false);
    void s.saveLink({ direct, custom: false });
  }
  return (
    <Card title={t("请求端点", "Request endpoint")}>
      <If when={current()}>
        <Actions>
          <Button
            testID="near-origin"
            size="small"
            disabled={s.link.busy()}
            variant={!current()!.custom && !current()!.direct ? "primary" : "secondary"}
            label={host(current()!.baseURL)}
            onPress={() => choose(false)}
          />
          <Button
            testID="near-direct"
            size="small"
            disabled={s.link.busy()}
            variant={!current()!.custom && current()!.direct ? "primary" : "secondary"}
            label={host(current()!.directBaseURL)}
            onPress={() => choose(true)}
          />
          <Button
            testID="near-custom"
            size="small"
            disabled={s.link.busy()}
            variant={current()!.custom ? "primary" : "secondary"}
            label={t("自定义", "Custom")}
            onPress={() => editing.set(!editing())}
          />
        </Actions>
        <If when={current()!.custom || editing()}>
          <Field
            label={t("自定义端点地址", "Custom endpoint URL")}
            hint="https://api.example.com"
            testID="near-address"
            value={endpoint()}
            change={address.set}
          />
          <Actions>
            <Button
              label={t("保存", "Save")}
              testID="near-save-endpoint"
              disabled={!endpoint().trim() || s.link.busy()}
              onPress={() => void saveEndpoint()}
            />
          </Actions>
        </If>
        <ToggleRow
          state={s}
          label={t("模型菜单显示自定义端点开关", "Show custom endpoint switch in the model menu")}
          value={current()!.customSwitch}
          onChange={(customSwitch) => void s.saveLink({ customSwitch })}
        />
      </If>
      <ResourceStatus
        state={s}
        field={s.link}
        id="link"
        loading={t("正在读取端点…", "Loading endpoints…")}
      />
    </Card>
  );
}

export function Images(props: Props) {
  const s = props.state;
  const {
    t,
    ui: { Card, Choice, Note, Button, Actions, Toggle },
  } = s;
  const current = s.images.value;
  const open = signal(false);
  const edits = signal<Pick<ImageSettings, "enabled" | "selection"> | undefined>(undefined);
  const draft = () => edits() ?? current()!;
  const count = () => Object.keys(draft().selection).length;
  async function save() {
    const value = edits();
    if (!value) return;
    const saved = await s.saveImages(value.enabled, value.selection);
    if (saved && edits() === value) edits.set(undefined);
  }
  // The Host treats every key in selection as enabled. Keep a disabled
  // model's preferred group local so browsing prices never opts it in.
  const preferred = signal<Record<string, string>>({});
  function groupFor(item: ImageSettings["models"][number]) {
    const value = draft().selection[item.model] ?? preferred()[item.model];
    return item.groups.some((entry) => entry.group === value)
      ? value
      : (item.groups[0]?.group ?? "");
  }
  function change(model: string, group: string, enabled: boolean) {
    if (s.images.busy()) return;
    if (group) preferred.set({ ...preferred(), [model]: group });
    if (!enabled && !draft().selection[model]) return;
    const selection = { ...draft().selection };
    if (enabled && group) selection[model] = group;
    else delete selection[model];
    edits.set({ enabled: draft().enabled, selection });
  }
  return (
    <Card>
      <Header
        state={s}
        id="images"
        title={t("图像生成", "Image generation")}
        open={open()}
        toggle={() => open.set(!open())}
        note={
          current()
            ? t(
                "已选 " + count() + " / " + current()!.models.length,
                count() + " / " + current()!.models.length + " selected",
              )
            : ""
        }
      />
      <ResourceStatus
        state={s}
        field={s.images}
        id="images"
        loading={t("正在读取图像模型…", "Loading image models…")}
      />
      <If when={open() && current()}>
        <ToggleRow
          state={s}
          label={t("启用 generate_image 工具", "Enable generate_image")}
          value={draft().enabled}
          onChange={(enabled) => {
            if (!s.images.busy()) edits.set({ selection: draft().selection, enabled });
          }}
        />
        <If when={!current()!.models.length}>
          <Note text={t("站点没有返回图像模型。", "No image models available.")} />
        </If>
        <If when={current()!.models.length}>
          <Note
            text={t(
              "分组决定计费倍率。打开右侧开关即可启用该模型。",
              "The billing group sets the rate. Use the switch to enable a model.",
            )}
          />
        </If>
        <Each of={current()!.models} key={(m) => m.model}>
          {(m) => (
            <View
              testID={"near-image-" + m().model}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <View style={{ flex: 1, minWidth: 144 }}>
                <Note text={m().model} />
              </View>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  width: 276,
                  maxWidth: "100%",
                  gap: 16,
                }}
              >
                <View testID={"near-image-group-" + m().model} style={{ flex: 1, minWidth: 0 }}>
                  <If
                    when={m().groups.length}
                    else={<Note text={t("暂无可用计费分组", "No billing groups available")} />}
                  >
                    <Choice
                      label={t("计费分组 · ", "Billing group · ") + m().model}
                      value={groupFor(m())}
                      disabled={s.images.busy()}
                      items={m().groups.map((g) => ({
                        value: g.group,
                        title: [g.group, g.ratio?.replace(/x$/, "×")].filter(Boolean).join(" · "),
                      }))}
                      change={(value) => change(m().model, value, !!draft().selection[m().model])}
                    />
                  </If>
                </View>
                <If when={m().groups.length || draft().selection[m().model]}>
                  <Toggle
                    label={m().model}
                    value={!!draft().selection[m().model]}
                    onChange={(enabled) => change(m().model, groupFor(m()), enabled)}
                  />
                </If>
              </View>
            </View>
          )}
        </Each>
        <Actions>
          <Button
            label={t("保存", "Save")}
            testID="near-save-images"
            disabled={!edits() || s.images.busy()}
            busy={s.images.busy()}
            onPress={() => void save()}
          />
        </Actions>
      </If>
    </Card>
  );
}

export function Spotlight(props: Props) {
  const s = props.state;
  const {
    t,
    ui: { Card, Choice, Field, Actions, Button, Note },
  } = s;
  const current = s.spotlight.value;
  const open = signal(false);
  const entry = () => current()?.models.find((m) => m.model === current()?.model);
  const editedBudget = signal<string | undefined>(undefined);
  const budget = () => editedBudget() ?? String(current()?.budgetChars ?? 3000);
  async function saveBudget() {
    const value = budget();
    const saved = await s.saveSpotlight({ budgetChars: Number(value) });
    if (saved && editedBudget() === value) editedBudget.set(undefined);
  }
  const valid = () =>
    Number.isInteger(Number(budget())) && Number(budget()) >= 400 && Number(budget()) <= 20000;
  const auto = () => t("自动（首个可用分组）", "Automatic (first available)");
  const busy = () => s.spotlight.busy() || s.probe.busy();
  return (
    <Card>
      <Header
        state={s}
        id="spotlight"
        title={t("Spotlight 聚焦提取", "Spotlight extraction")}
        open={open()}
        toggle={() => open.set(!open())}
        note={
          current()
            ? [
                current()!.enabled ? t("已启用", "On") : t("已关闭", "Off"),
                current()!.model,
                current()!.thinking,
              ]
                .filter(Boolean)
                .join(" · ")
            : ""
        }
      />
      <ResourceStatus
        state={s}
        field={s.spotlight}
        id="spotlight"
        loading={t("正在读取聚焦提取设置…", "Loading Spotlight settings…")}
      />
      <If when={open() && current()}>
        <ToggleRow
          state={s}
          label={t("启用 spotlight 工具", "Enable spotlight")}
          value={current()!.enabled}
          onChange={(enabled) => void s.saveSpotlight({ enabled })}
        />
        <If
          when={current()!.models.length}
          else={<Note text={t("暂无可用的聚焦提取模型。", "No Spotlight models available.")} />}
        >
          <ToggleRow
            state={s}
            label={t("在右侧栏显示可视化", "Show visualization in sidebar")}
            value={current()!.showVisualization}
            onChange={(showVisualization) => void s.saveSpotlight({ showVisualization })}
          />
          <Note text={t("模型", "Model")} />
          <Choice
            settings
            label={t("模型", "Model")}
            disabled={busy()}
            value={current()!.model}
            items={current()!.models.map((m) => ({ value: m.model, title: m.model }))}
            change={(model) => void s.saveSpotlight({ model, group: "" })}
          />
          <Note text={t("计费分组", "Billing group")} />
          <Choice
            settings
            label={t("计费分组", "Billing group")}
            disabled={busy()}
            value={current()!.group}
            items={[
              { value: "", title: auto() },
              ...(entry()?.groups ?? []).map((g) => ({ value: g, title: g })),
            ]}
            change={(group) => void s.saveSpotlight({ group })}
          />
          <If when={entry()?.thinkingLevels.length}>
            <Note text={t("思考强度", "Reasoning effort")} />
            <Choice
              settings
              label={t("思考强度", "Reasoning effort")}
              disabled={busy()}
              value={current()!.thinking}
              items={entry()!.thinkingLevels.map((level) => ({ value: level, title: level }))}
              change={(value) => {
                const thinking = entry()?.thinkingLevels.find((level) => level === value);
                if (thinking) void s.saveSpotlight({ thinking });
              }}
            />
          </If>
          <Field
            testID="near-budget"
            label={t("默认返回字符预算", "Character budget")}
            value={budget()}
            change={editedBudget.set}
          />
          <If when={!valid()}>
            <Note
              error
              text={t("请输入 400 到 20000 的整数。", "Enter an integer between 400 and 20000.")}
            />
          </If>
          <Actions>
            <Button
              label={t("保存", "Save")}
              testID="near-save-budget"
              disabled={busy() || !valid() || current()!.budgetChars === Number(budget())}
              onPress={() => void saveBudget()}
            />
            <Button
              label={t("测试连接", "Test connection")}
              variant="secondary"
              testID="near-probe"
              busy={s.probe.busy()}
              disabled={busy() || !current()!.model}
              onPress={() => void s.testSpotlight()}
            />
          </Actions>
          <If when={s.probe.value()}>
            <Note
              error={!s.probe.value()!.ok}
              text={[
                "HTTP " + s.probe.value()!.status,
                s.probe.value()!.message || s.probe.value()!.error,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          </If>
          <If when={s.probe.error()}>
            <Note error text={s.probe.error()} />
          </If>
        </If>
      </If>
    </Card>
  );
}
