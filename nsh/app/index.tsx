import { Clipboard, linkedSignal, signal, View } from "nsh";
import type { SlotComponent } from "@dsh-nsh/extensions";
import type { Controller } from "../shared/controller";
import { Endpoint, Images, Spotlight, ResourceStatus } from "./tools";
import { Trend } from "./usage";
export { GroupEntry, GroupPane } from "./groups";

function Account(props: { state: Controller }) {
  const s = props.state;
  const {
    t,
    ui: { Badge, Button, Actions, Note, Card, Caption },
  } = s;
  const confirm = signal(false);
  const copied = linkedSignal(() => {
    void s.pending()?.userCode;
    return "";
  });
  const current = s.account.value;
  const busy = s.account.busy;
  async function copy(value: string) {
    const code = s.pending()?.userCode;
    const result = await Clipboard.writeText(value).catch(() => "failed");
    if (s.active() && code === s.pending()?.userCode)
      copied.set(result === "failed" ? t("复制失败", "Copy failed") : t("已复制", "Copied"));
  }
  return (
    <View style={{ gap: 10 }}>
      <Actions>
        <If when={!current() && busy()}>
          <Note text={t("正在读取登录状态…", "Loading sign-in status…")} />
        </If>
        <If when={current()}>
          <Badge
            label={
              s.connected()
                ? t("已登录", "Signed in")
                : s.pending()
                  ? t("等待授权…", "Waiting for authorization…")
                  : t("未登录", "Signed out")
            }
            tone={s.connected() ? "up" : "neutral"}
          />
        </If>
        <If when={current() && !s.pending()}>
          <If
            when={s.connected()}
            else={
              <Button
                testID="near-login"
                label={t("登录", "Sign in")}
                busy={s.authorizing()}
                onPress={() => void s.authorize("authorize")}
              />
            }
          >
            <Button
              testID="near-logout"
              variant={confirm() ? "danger" : "secondary"}
              label={confirm() ? t("确认断开", "Confirm disconnect") : t("断开连接", "Disconnect")}
              disabled={s.disconnecting()}
              onPress={() => {
                if (!confirm()) return confirm.set(true);
                confirm.set(false);
                void s.authorize("logout");
              }}
            />
            <If when={!confirm() && !s.disconnecting()}>
              <Button
                testID="near-refresh"
                label={t("刷新状态", "Refresh status")}
                variant="secondary"
                busy={s.refreshing()}
                onPress={s.refresh}
              />
            </If>
            <If when={confirm()}>
              <Button
                variant="ghost"
                label={t("取消", "Cancel")}
                onPress={() => confirm.set(false)}
              />
            </If>
          </If>
        </If>
        <If when={!current() && s.account.error()}>
          <Button
            testID="near-retry-status"
            variant="secondary"
            label={t("重试", "Retry")}
            onPress={() => void s.authorize()}
          />
        </If>
      </Actions>
      <If when={s.pending()}>
        <Actions>
          <Badge label={s.pending()!.userCode} />
          <Button
            variant="secondary"
            label={t("复制验证码", "Copy code")}
            onPress={() => void copy(s.pending()!.userCode)}
          />
          <Button
            variant="secondary"
            testID="near-open"
            label={t("打开授权页面", "Open authorization page")}
            onPress={() => void s.open()}
          />
          <Button
            variant="ghost"
            label={t("复制链接", "Copy link")}
            onPress={() => void copy(s.pending()!.verificationUriComplete)}
          />
          <Button
            variant="ghost"
            testID="near-cancel"
            label={t("取消", "Cancel")}
            onPress={() => void s.authorize("cancel")}
          />
        </Actions>
        <Note text={s.pending()!.verificationUri} />
        <If when={s.openingError()}>
          <Note error text={s.openingError()} />
        </If>
        <If when={copied()}>
          <Note text={copied()} />
        </If>
      </If>
      <If when={!s.authorizing() && (s.account.error() || current()?.error)}>
        <Note error text={s.account.error() || current()?.error || ""} />
      </If>
      <If when={s.connected()}>
        <Card
          title={current()?.account?.displayName || current()?.account?.username || "NearToken"}
        >
          <Caption
            label={t("剩余额度", "Remaining credit")}
            note={current()?.account?.balance ?? "—"}
          />
          <Caption label={t("已用额度", "Credit used")} note={current()?.account?.used ?? "—"} />
        </Card>
      </If>
    </View>
  );
}

function Overview(props: { state: Controller }) {
  const s = props.state;
  const {
    t,
    ui: { Card, Caption, Button, Note, Actions },
  } = s;
  const value = () => {
    const v = s.usage.value();
    return v?.available ? v : undefined;
  };
  const unavailable = () => {
    const v = s.usage.value();
    return v && !v.available && v.reason === "unsupported";
  };
  return (
    <Card title={t("数据概览", "Usage overview")}>
      <Actions>
        <Each of={["day", "week", "month"] as const}>
          {(range) => (
            <Button
              size="small"
              variant={s.range() === range() ? "primary" : "secondary"}
              disabled={s.usage.busy()}
              testID={"near-" + range()}
              label={
                { day: t("日", "Day"), week: t("周", "Week"), month: t("月", "Month") }[range()]
              }
              onPress={() => s.overview(range())}
            />
          )}
        </Each>
      </Actions>
      <ResourceStatus
        state={s}
        field={s.usage}
        id="usage"
        loading={t("正在读取用量…", "Loading usage…")}
      />
      <If when={!s.usage.busy() && !s.usage.error() && !value()}>
        <Note
          text={
            unavailable()
              ? t("站点未提供用量统计。", "Usage is unavailable on this site.")
              : t("暂时无法读取用量。", "Usage could not be loaded.")
          }
        />
        <If when={!unavailable()}>
          <Actions>
            <Button size="small" label={t("重试", "Retry")} onPress={() => s.overview(s.range())} />
          </Actions>
        </If>
      </If>
      <If when={value()}>
        <Caption
          label={t("消耗", "Spent")}
          note={value()!.spent + " · " + value()!.tokens + " tokens"}
        />
        <If
          when={value()!.models.length}
          else={<Note text={t("此时间段暂无用量。", "No usage in this period.")} />}
        >
          <Trend state={s} usage={value()!} />
        </If>
      </If>
    </Card>
  );
}

export const NearTokenDetails: SlotComponent = (props) => {
  const s = props.state as Controller;
  return (
    <View style={{ gap: 16 }}>
      <Account state={s} />
      <If when={s.connected()}>
        <Overview state={s} />
      </If>
      <Endpoint state={s} />
      <If when={s.connected()}>
        <Images state={s} />
        <Spotlight state={s} />
      </If>
    </View>
  );
};
