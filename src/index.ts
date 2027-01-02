/**
 * Host loader entry for the NearToken provider plugin: a sign-in surface for
 * NearToken, the provider route that sign-in inserts, and the browser half
 * (src/client) that renders both the settings page and the grouped model seat.
 *
 * The route is inserted only while an API key is stored — see
 * {@link NearTokenProvider} — so a fresh install shows no NearToken models until
 * the user signs in from the settings page.
 */
import { randomBytes } from 'node:crypto'
import z from '@deepseek-ai/schemastery'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { LlmError } from '@deepseek-ai/dsh-llm'
// Type-only: pulls the ctx.webServer merge for the settings-page routes.
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { NearTokenModelOverride } from './host/adapter.ts'
import { registerDshGo } from './host/dsh-go/register.ts'
import type { DshGoDeps } from './host/dsh-go/types.ts'
import { NearTokenAccount } from './host/account.ts'
import { NearTokenExaClient } from './host/exa-client.ts'
import { registerExaTools } from './host/exa-tools.ts'
import { NearTokenSpotlightClient, SPOTLIGHT_DEFAULT_MODEL, spotlightCatalogModels } from './host/spotlight-client.ts'
import { SpotlightTraceStore } from './host/spotlight-shaper.ts'
import { registerSpotlightTool } from './host/spotlight-tool.ts'
import { imageCatalog, NearTokenImageSettings, parseImagePatch } from './host/image-settings.ts'
import { registerGenerateImageTool } from './host/image-tool.ts'
import { registerReadAudioTool } from './host/audio-tool.ts'
import { NearTokenImageClient } from './host/images.ts'
import { ReceiptBatcher } from './host/receipt-batcher.ts'
import { SessionBilling } from './host/session-billing.ts'
import { PrivacyService } from './host/privacy/service.ts'
import type { PrivacySettings } from './host/privacy/service.ts'
import { PRIVACY_NOTICE } from './host/privacy/notice.ts'
import { resolveLineageChoice, sessionLineageOf } from './host/session-key.ts'
import { NearTokenSessionPreferences } from './host/session-preference.ts'
import { NearTokenProvider } from './host/provider-mount.ts'
import { decodeRoute } from './host/route-id.ts'
import { groupOffers } from './host/model-labels.ts'
import { resolvePreferredOffering } from './host/chat-select.ts'
import { DEFAULT_DIRECT_ENDPOINT, relayBaseURL as resolveRelayBaseURL } from './host/relay.ts'
import { openInSystemBrowser } from './host/browser.ts'
import type {
  NearTokenGroupPatch,
  NearTokenGroupState,
  NearTokenGuardState,
  NearTokenLinkPatch,
  NearTokenLinkState,
  NearTokenModelMeta,
  NearTokenPrivacyPatch,
  NearTokenPrivacyState,
  NearTokenServiceTierPatch,
  NearTokenServiceTierState,
  NearTokenSpotlightPatch,
  NearTokenSpotlightSettings,
  NearTokenSpotlightState,
} from './protocol.ts'
import { isGptModel, isServiceTier, normalizeSpotlightThinking } from './protocol.ts'
import { registerNearTokenRoutes } from './host/routes.ts'
import type { ImageSource } from './host/wire-images.ts'
import { NearTokenWhitelist } from './host/whitelist.ts'
import type { WhitelistSettings } from './host/whitelist.ts'

/** The single provider route this plugin owns. */
const PROVIDER = 'neartoken'

/** Display name of that route wherever the application lists it. */
const DISPLAY_NAME = 'NearToken'

/** Settings namespace the configurable-provider entry reports. */
const SETTINGS_NS = 'ui-neartoken-provider'

/**
 * The credential reference the placeholder derivation secret is stored under.
 *
 * A placeholder is a keyed hash of the value it stands for, so the secret decides
 * every code: the same value must derive the same one for as long as a
 * conversation can come back — past a restart included, or the signature an
 * upstream issued for a thinking block would no longer match its own text.
 */
const PRIVACY_KEY_REF = 'NEARTOKEN_PRIVACY_KEY'

/**
 * The context window every model reports until something better answers.
 *
 * A harness model without one loses automatic compaction outright, so this
 * cannot be optional. 200K is the smallest capacity among the chat models the
 * site typically offers: guessing low costs an early summary, guessing high
 * costs a rejected request.
 */
const DEFAULT_CONTEXT_WINDOW = 200_000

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
function bilingual(en: string, zh: string): { en: string; zh: string } {
  return { en, zh }
}

/** One operator-stated fact about one bare model name. */
const modelOverride = z.object({
  /** Context capacity in tokens. */
  contextWindow: z.number().step(1).min(1).i18n(bilingual(
    'Context capacity in tokens.',
    '上下文容量，单位 token',
  )),
  /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
  maxTokens: z.number().step(1).min(1).i18n(bilingual(
    'Output ceiling in tokens; the only source that puts max_tokens on the wire.',
    '输出上限，单位 token；填了才会在请求里带上 max_tokens',
  )),
  /** Selectable reasoning levels, for a model no catalog entry describes. */
  reasoning: z.array(z.string()).i18n(bilingual(
    'Selectable reasoning levels, in the order the selector shows them.',
    '可选的思考档位，按这里的顺序显示',
  )),
  /** Input modalities (`text` / `image` / `audio`); without `image` the harness refuses image requests. */
  input: z.array(z.string()).i18n(bilingual(
    'Input modalities (text / image / audio); without image the harness refuses image requests.',
    '输入类型（text / image / audio）；没有 image 时不会发送图片',
  )),
})

/**
 * The slice of the Host's Session controller a native model switch reads.
 *
 * The service belongs to `@deepseek-ai/dsh-api-session-controller`, which this
 * plugin does not require, so only the one method a switch calls is declared
 * here and the service itself is cast into this shape.
 */
interface SessionModelSwitch {
  /**
   * Select one Session-local model.
   * @param request - the Session and the complete selection.
   * @returns after the selection is recorded for the next step.
   */
  selectModel(request: {
    readonly sessionId: string
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }): Promise<unknown>
}

/** The slice of the settings service this plugin uses. */
interface SettingsPresentation {
  /**
   * Register this plugin's settings-page policy.
   * @param presentation - whether the shell may generate a page of its own.
   * @param owner - the plugin instance the policy belongs to.
   * @returns the disposer, registering with the caller's effects.
   */
  configure(presentation: { auto?: boolean }, owner?: unknown): () => void
}

/** Resolved configuration shape the loader hands to {@link apply}. */
export interface Options {
  baseURL: string
  /** Origin the long-connection switch moves the model-facing endpoints to. */
  directEndpoint: string
  /** Whether the model-facing `/v1` family leaves from `directEndpoint`. */
  directLink: Volatile<boolean>
  /** The custom endpoint the settings page stored, and whether it overrides both origins above. */
  customEndpoint: Volatile<{ enabled: boolean; url: string }>
  /** Whether the model seat's menu offers the custom-endpoint switch at all. */
  seatCustomSwitch: Volatile<boolean>
  /** Whether a Gemini-4 request body has its file-reference guidance rewritten in Chinese. */
  antiDegrade: Volatile<boolean>
  /** The masking switch and the rule buckets it runs. */
  privacy: Volatile<PrivacySettings>
  apiKeyEnv: string
  catalogTtlMs: number
  /** The capacity every model without a better answer reports, in tokens. */
  defaultContextWindow: number
  /** Operator-stated facts per bare model name: capacity and reasoning levels. */
  modelOverrides: Record<string, NearTokenModelOverride>
  /** Model names kept visible in the model picker; empty shows every model. */
  enabledModels: Volatile<string[]>
  /** Preferred group reference (`"#3"`) keyed by bare model id. */
  preferredGroups: Volatile<Record<string, string>>
  /** Per-model meta overrides the settings page edits beside the whitelist. */
  modelMeta: Volatile<Record<string, NearTokenModelMeta>>
  /** Longest edge, in pixels, one request image keeps. */
  imageMaxEdge: number
  /** Encoded-byte ceiling for one request image. */
  imageMaxBytes: number
  /** How long one image generation may take, in milliseconds. */
  imageTimeoutMs: number
  /** The image-generation setting: the tool's switch and one group per enabled model. */
  imageGeneration: Volatile<{ enabled: boolean; models: Record<string, string> }>
  /** The web-search setting: the tools' switch, the group they bill to, and their two budgets. */
  exaSearch: Volatile<{
    enabled: boolean
    group: string
    maxResults: number
    maxCharacters: number
    timeoutMs: number
  }>
  /** The Spotlight line-scoring setting: switch, model, group, effort, threshold, and budgets. */
  spotlight: Volatile<NearTokenSpotlightSettings>
}

/** Configuration surface; prototype keeps every knob optional. */
export const Config = z.object({
  /** Site root without a trailing slash. */
  baseURL: z.string().default('https://neartoken.cc').i18n(bilingual(
    'Site root without a trailing slash.',
    '站点根地址，不带结尾的 /，例如 https://neartoken.cc',
  )),
  /**
   * Origin the long-connection switch moves the model-facing `/v1` family to.
   * The dashboard endpoints (`/api/*`) stay on `baseURL` either way.
   */
  directEndpoint: z.string().default(DEFAULT_DIRECT_ENDPOINT).i18n(bilingual(
    'Origin the long-connection switch moves the model-facing /v1 family to; the /api routes stay on the site root.',
    '长连接开关把模型请求迁到的直连地址；站点接口仍然走站点根地址',
  )),
  /**
   * The long-connection switch: whether `/v1` requests leave from
   * `directEndpoint` instead of the site root. Volatile, so the model picker's
   * toggle reaches this running plugin without a remount.
   */
  directLink: z.boolean().default(false).volatile().i18n(bilingual(
    'The long-connection switch: whether /v1 requests leave from directEndpoint instead of the site root.',
    '长连接开关：模型请求是否改从直连地址发出',
  )),
  /**
   * The custom endpoint: the address the settings page stores, and whether the
   * model-facing `/v1` family should use it instead of the site root or
   * `directEndpoint`. One record so a save stores the switch and the address
   * together; volatile, so the switch takes effect without a remount.
   */
  customEndpoint: z.object({
    /** Whether the stored address overrides both of the other origins. */
    enabled: z.boolean().default(false).i18n(bilingual(
      'Whether the stored address overrides both of the other origins.',
      '是否用这个地址替代站点根地址和直连地址',
    )),
    /** The address, without a trailing slash; empty until the reader fills one in. */
    url: z.string().default('').i18n(bilingual(
      'The address, without a trailing slash; empty until one is filled in.',
      '端点地址，不带结尾的 /',
    )),
  }).volatile().i18n(bilingual(
    'The custom endpoint: the address the settings page stores, and whether it overrides the other two origins.',
    '自定义端点：设置页保存的地址，以及是否用它替代上面两个地址',
  )),
  /**
   * Whether the model seat's menu offers the custom-endpoint switch at all.
   * The switch itself stays on the settings page either way; this only hides
   * the per-menu shortcut. Volatile, so the settings page's toggle reaches
   * this running plugin without a remount.
   */
  seatCustomSwitch: z.boolean().default(true).volatile().i18n(bilingual(
    'Whether the model menu offers the custom-endpoint switch.',
    '模型菜单是否显示“使用自定义端点”开关',
  )),
  /**
   * The anti-degradation switch: whether a Gemini-4 request body carries the
   * harness's file-reference guidance in Chinese instead of English. Volatile,
   * so the model picker's toggle reaches this running plugin without a remount.
   */
  antiDegrade: z.boolean().default(false).volatile().i18n(bilingual(
    'Whether a Gemini-4 request body carries the file-reference guidance in Chinese instead of English.',
    '防降智：把 Gemini-4 请求里的文件引用说明改写成中文再发出',
  )),
  /**
   * The masking switch: whether a request body has its private spans replaced
   * with placeholders before it leaves for the site, and the answer's values put
   * back. Volatile, so a save on the settings page reaches the next request
   * without a remount.
   */
  privacy: z.object({
    /** Whether masking runs at all. */
    enabled: z.boolean().default(false).i18n(bilingual(
      'Whether private spans are replaced with placeholders before a request leaves.',
      '发送前是否把私密内容替换成占位符',
    )),
    /** Whether keys, tokens, passwords and private keys are masked. */
    secrets: z.boolean().default(true).i18n(bilingual(
      'Whether keys, tokens, passwords and private keys are masked.',
      '遮蔽密钥、令牌、密码和私钥',
    )),
    /** Whether emails, phone and card numbers, and private addresses are masked. */
    personal: z.boolean().default(true).i18n(bilingual(
      'Whether emails, phone and card numbers, and private addresses are masked.',
      '遮蔽邮箱、手机号、卡号与内网地址',
    )),
    /** Whether the user name inside a home directory is masked. */
    paths: z.boolean().default(false).i18n(bilingual(
      'Whether the user name inside a home directory is masked.',
      '遮蔽主目录里的用户名',
    )),
    /** The user's own words: names, hosts, project codenames. */
    words: z.array(z.string()).default([]).i18n(bilingual(
      'Words of your own to mask wherever they appear: names, hosts, codenames.',
      '自己的词表：人名、主机名、项目代号，出现在哪里都遮蔽',
    )),
    /** Values that go as written whichever rule finds them. */
    allow: z.array(z.string()).default([]).i18n(bilingual(
      'Values that go as written, whichever rule would have masked them.',
      '放行名单：这些值原样发出，不被任何规则遮蔽',
    )),
  }).volatile().i18n(bilingual(
    'Masking: whether a request body carries placeholders instead of the private values in it.',
    '隐私替换：请求体里的私密内容改由占位符代替',
  )),
  /** Credential reference the sign-in writes and the adapter resolves. */
  apiKeyEnv: z.string().default('NEARTOKEN_API_KEY').i18n(bilingual(
    'Credential reference the sign-in writes and the adapter resolves.',
    '登录写入、模型请求读取的凭据名，通常不用改',
  )),
  /** How long one pricing load stays fresh, in milliseconds. */
  catalogTtlMs: z.number().default(300_000).i18n(bilingual(
    'How long one pricing load stays fresh, in milliseconds.',
    '模型与分组清单缓存多久，单位毫秒',
  )),
  /**
   * The capacity every model reports when the site does not declare one. Set it
   * below the smallest model the site offers.
   */
  defaultContextWindow: z.number().step(1).min(1).default(DEFAULT_CONTEXT_WINDOW).i18n(bilingual(
    'The capacity every model reports when the site does not declare one; set it below the smallest model the site offers.',
    '站点没写上下文时按多少 token 计算，请填得比站点最小的模型更低',
  )),
  /**
   * Per-model corrections, keyed by bare model name: the way to fix a capacity
   * or teach a brand-new model its reasoning levels without publishing a new
   * plugin version. Anything here wins over the site.
   */
  modelOverrides: z.dict(modelOverride).default({}).i18n(bilingual(
    'Per-model corrections keyed by bare model name: fix a capacity or teach a new model its reasoning levels; anything here wins over the site.',
    '按模型名（不带分组）校正容量和思考档位，这里的值优先于站点',
  )),
  /**
   * The model whitelist: the catalog models the settings page keeps visible.
   * Empty means no whitelist, so every model the site offers is advertised.
   * Volatile, so the page's save reaches the running plugin through Settings
   * without remounting it.
   */
  enabledModels: z.array(z.string()).default([]).volatile().i18n(bilingual(
    'The model whitelist: the catalog models kept visible; empty advertises every model the site offers.',
    '白名单：保留可见的模型名，留空就是站点所有模型都显示',
  )),
  /**
   * Saved preferred group reference (`"#3"`) keyed by bare model id.
   * Reused when a new conversation selects that model or when the current
   * conversation's group is not offered by it. Volatile, so picking a group
   * persists to the profile patch without remounting the plugin.
   */
  preferredGroups: z.dict(z.string()).default({}).volatile().i18n(bilingual(
    'Preferred group reference (e.g. "#3") keyed by bare model id, reused when a session has no matching choice.',
    '模型偏好分组引用（如 "#3"），按裸模型名索引；新对话或当前会话无匹配分组时自动选中',
  )),
  /**
   * Per-model meta overrides the settings page edits beside the whitelist,
   * keyed by bare model name. Each member wins over the operator's
   * `modelOverrides` entry and the site's declaration alike; omitted members
   * fall through. Volatile like the whitelist, so the page's save reaches the
   * running plugin without a remount.
   */
  modelMeta: z.dict(z.object({
    contextWindow: z.number().step(1).min(1).i18n(bilingual(
      'Context capacity in tokens.',
      '上下文容量，单位 token',
    )),
    maxTokens: z.number().step(1).min(1).i18n(bilingual(
      'Output ceiling in tokens.',
      '输出上限，单位 token',
    )),
    input: z.array(z.union([z.const('text'), z.const('image'), z.const('audio')])).i18n(bilingual(
      'Input modalities (text / image / audio).',
      '输入类型（text / image / audio）',
    )),
  })).default({}).volatile().i18n(bilingual(
    'Per-model meta overrides edited beside the whitelist, keyed by bare model name; each member wins over modelOverrides and the site alike.',
    '与白名单一起编辑的模型信息覆盖，按模型名索引，优先于 modelOverrides 与站点',
  )),
  /**
   * Longest edge, in pixels, of one image on the wire. A model reads a picture
   * through a fixed visual grid, so detail past roughly 2048 pixels on the long
   * edge is billed and uploaded without being seen; a larger image is scaled down
   * to this bound before it is sent.
   */
  imageMaxEdge: z.number().step(1).min(1).default(2_048).i18n(bilingual(
    'Longest edge one request image keeps, in pixels; a larger image is scaled down before it is sent.',
    '一张图发出前保留的最长边，单位像素，超出会被缩小',
  )),
  /**
   * Encoded-byte ceiling for one request image. An image already inside both
   * bounds travels unchanged; one that is not is re-encoded down through the
   * encoder's quality ladder until it fits, converting a screenshot PNG to JPEG
   * or WebP on the way.
   */
  imageMaxBytes: z.number().step(1).min(1_024).default(2 * 1024 * 1024).i18n(bilingual(
    'Encoded-byte ceiling for one request image; a larger one is re-encoded down until it fits.',
    '一张图发出前的体积上限，超出会重新压缩到上限内',
  )),
  /**
   * How long one picture may take. The site's image models routinely need
   * 25-60 seconds, and a discounted group measured 114 seconds on a good day, so
   * the default leaves room for that rather than sitting just above the median.
   */
  imageTimeoutMs: z.number().step(1).min(5_000).default(300_000).i18n(bilingual(
    'How long one picture may take, in milliseconds.',
    '一张图最多等多久，单位毫秒',
  )),
  /**
   * The image-generation setting: whether the `generate_image` tool is mounted
   * for this profile, and the group each enabled picture model bills to. Off by
   * default — a profile that never draws pays for no tool row. Volatile like the
   * whitelist, so the settings page's save reaches the running plugin without a
   * remount.
   */
  imageGeneration: z.object({
    /** Whether the tool is mounted. */
    enabled: z.boolean().default(false).i18n(bilingual(
      'Whether the generate_image tool is mounted for this profile.',
      '是否为这个配置挂上 generate_image 画图工具',
    )),
    /** Bare model name to the group name its requests route through. */
    models: z.dict(z.string()).default({}).i18n(bilingual(
      'Bare model name to the group name its requests route through.',
      '画图模型对应的分组，按裸模型名索引',
    )),
  }).volatile().i18n(bilingual(
    'The image-generation setting: whether generate_image is mounted, and the group each enabled picture model bills to.',
    '图像生成：开关，以及每个模型画图时走哪个分组',
  )),
  /**
   * The web-search setting: whether `exa_search` / `exa_fetch` are mounted, the
   * group they bill to, and the budgets that decide a call's cost and context.
   * On by default — a search costs a fraction of a picture, and a profile that
   * has no Exa channel simply gets a clear refusal instead of a hidden tool.
   * Volatile, so a save reaches this running plugin without a remount.
   */
  exaSearch: z.object({
    /** Whether the tools are mounted. */
    enabled: z.boolean().default(true).i18n(bilingual(
      'Whether exa_search and exa_fetch are mounted for this profile.',
      '是否为这个配置挂上 exa_search / exa_fetch 联网工具',
    )),
    /** Group every call bills to; empty takes the catalog's first offering. */
    group: z.string().default('').i18n(bilingual(
      'Group every call bills to; empty takes the catalog\'s first offering.',
      '每次搜索走哪个分组，留空用清单里的第一个',
    )),
    /** Most results one search may return. Money and context both grow with it. */
    maxResults: z.number().step(1).min(1).max(100).default(8).i18n(bilingual(
      'Most results one search may return; money and context both grow with it.',
      '一次搜索最多返回几条结果，条数越多越贵也越占上下文',
    )),
    /** Longest text one hit or page may contribute, in characters. */
    maxCharacters: z.number().step(1).min(200).default(6_000).i18n(bilingual(
      'Longest text one hit or page may contribute, in characters.',
      '每条结果或每个页面最多摘多少字符',
    )),
    /** How long one search or fetch may take, in milliseconds. */
    timeoutMs: z.number().step(1).min(1_000).default(60_000).i18n(bilingual(
      'How long one search or fetch may take, in milliseconds.',
      '一次搜索或抓取最多等多久，单位毫秒',
    )),
  }).volatile().i18n(bilingual(
    'The web-search setting: whether the tools are mounted, the group they bill to, and the budgets behind a call.',
    '联网搜索：开关、账单分组，以及一次调用的预算',
  )),
  /** Stencil Spotlight extraction tool (`spotlight`) configuration. */
  spotlight: z.object({
    enabled: z.boolean().default(false).i18n(bilingual(
      'Whether the spotlight tool and its system-prompt guidance are mounted for this profile.',
      '是否为这个配置挂上 spotlight 工具及使用引导提示词',
    )),
    showVisualization: z.boolean().default(true).i18n(bilingual(
      'Whether to show the Spotlight Right-Sidebar visualization panel.',
      '是否在右侧栏显示 Spotlight 分数与采用行可视化',
    )),
    model: z.string().default(SPOTLIGHT_DEFAULT_MODEL).i18n(bilingual(
      'Spotlight model name (defaults to Whiskers).',
      'Spotlight 模型名称（默认 Whiskers）',
    )),
    group: z.string().default('').i18n(bilingual(
      'Group to bill Spotlight calls to; empty picks the first group offering the model.',
      'Spotlight 计费分组，留空使用首个可用分组',
    )),
    thinking: z.union([z.const('low'), z.const('med'), z.const('high'), z.const('max'), z.const('medium')]).default('med').i18n(bilingual(
      'Spotlight reasoning effort (low / med / high / max).',
      'Spotlight 思考强度（low / med / high / max）',
    )),
    budgetChars: z.number().step(100).min(400).max(20_000).default(3_000).i18n(bilingual(
      'Default visible character budget for spotlight excerpts (OMP default: 3000).',
      'spotlight 返回片段的默认字符预算（OMP 默认 3000）',
    )),
    minChars: z.number().step(1).min(0).default(0).i18n(bilingual(
      'Legacy unused field kept for profile compatibility.',
      '兼容旧配置的保留字段',
    )),
    timeoutMs: z.number().step(1).min(1_000).default(8_000).i18n(bilingual(
      'Maximum time in milliseconds to wait for Spotlight before lexical fallback.',
      'Spotlight 单次超时时间（毫秒），超时自动降级',
    )),
    threshold: z.number().min(0).max(1).default(0.55).i18n(bilingual(
      'Legacy unused field kept for profile compatibility.',
      '兼容旧配置的保留字段',
    )),
  }).volatile().i18n(bilingual(
    'Spotlight extraction tool settings.',
    'Spotlight 聚焦提取工具设置',
  )),
})

/** Required services: the LLM registry the adapter mounts into. */
export const inject = ['llm']

/**
 * Register the account, the provider route, and the settings-page routes.
 * @param ctx - host context.
 * @param config - resolved plugin configuration.
 */
export function apply(ctx: Context, config: Options): void {
  // A reference outside the grammar can never have a stored value, so this is
  // a load-time configuration error rather than a sign-in that writes nowhere.
  if (!isCredentialRefName(config.apiKeyEnv)) {
    throw LlmError.fromFailure({
      message: `neartoken: apiKeyEnv "${config.apiKeyEnv}" is not a credential reference name`,
      code: 'CONFIG_REFERENCE_INVALID',
    })
  }
  const resolveApiKey = async (): Promise<string> => {
    const credentials = ctx.get('credentials')
    const hit = credentials === undefined
      ? undefined
      : await credentials.resolve(credentialRef(config.apiKeyEnv))
    const value = hit?.value ?? process.env[config.apiKeyEnv]
    if (typeof value !== 'string' || value.length === 0) {
      throw new LlmError(
        `neartoken: no API key for provider route "${PROVIDER}"; connect NearToken on the settings page`
        + ` (it stores ${config.apiKeyEnv} through the credentials service), or export that variable`
        + ' in the launching environment',
        'MISSING_CREDENTIAL',
      )
    }
    return value
  }
  // The model-facing origin follows the picker's switch; the dashboard routes
  // below keep talking to the site root, which is the only origin serving
  // `/api/*`.
  const relayBaseURL = (): string => {
    const custom = config.customEndpoint.get()
    return resolveRelayBaseURL(
      config.baseURL, config.directLink.get(), config.directEndpoint, custom.enabled ? custom.url : '',
    )
  }
  // The derivation secret lives beside the API key. Without a credential store
  // masking still runs, but only with a per-process key: an older conversation
  // then shows placeholders nobody can put back, rather than values nobody
  // should have sent.
  const resolvePrivacyKey = async (): Promise<string> => {
    const credentials = ctx.get('credentials')
    if (credentials === undefined) {
      ctx.logger.warn(
        `neartoken: no credentials service, so ${PRIVACY_KEY_REF} cannot be stored; masking uses a per-process key`,
      )
      return randomBytes(32).toString('hex')
    }
    const stored = (await credentials.resolve(credentialRef(PRIVACY_KEY_REF)))?.value
    if (typeof stored === 'string' && stored.length >= 16) return stored
    const created = randomBytes(32).toString('hex')
    await credentials.set(credentialRef(PRIVACY_KEY_REF), created)
    return created
  }
  const privacy = new PrivacyService({ settings: () => config.privacy.get(), key: resolvePrivacyKey })
  // The upstream never sees a real value, so the prompt has to say what a
  // placeholder is; without that a model reads one as text to build around.
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.section({
      name: 'neartoken:privacy-placeholders',
      order: 100,
      text: () => (privacy.enabled() ? PRIVACY_NOTICE : ''),
      interpolate: false,
    }), 'neartoken: privacy placeholder notice')
  })
  /** The profile home the per-conversation tables live under, when exposed. */
  const profileHome = (): string | undefined => {
    const profile = ctx.get('profileContext') as { home?: unknown } | undefined
    return typeof profile?.home === 'string' ? profile.home : undefined
  }
  // Which group each conversation routes through. The catalog lists a model
  // once, so this is the only place the choice lives: in memory for the
  // request path, and in one file under the profile home so a restart keeps
  // every conversation where the user put it.
  const preferences = new NearTokenSessionPreferences({
    home: profileHome,
    logger: { warn: (message, error) => { ctx.logger.warn(message, error) } },
  })
  // The service tier each GPT conversation asks the site for. The same table
  // shape as the group, in its own file: a damaged list costs one level.
  const tiers = new NearTokenSessionPreferences({
    home: profileHome,
    file: 'neartoken-service-tiers.json',
    logger: { warn: (message, error) => { ctx.logger.warn(message, error) } },
  })
  // Subagent sessions inherit group and service-tier choices from their parent
  // conversation while keeping their own session id for channel affinity.
  const parentSessionOf = (id: string): string | undefined => {
    const sessions = ctx.get('sessions') as {
      get?: (sessionId: string) => { header?: { origin?: string; parentSession?: string } } | undefined
    } | undefined
    const header = sessions?.get?.(id)?.header
    return header?.origin === 'subagent' ? header.parentSession : undefined
  }
  const lineageOf = (session: string): string[] => sessionLineageOf(session, parentSessionOf)
  let billing: SessionBilling | undefined
  const provider = new NearTokenProvider(ctx, {
    provider: PROVIDER,
    displayName: DISPLAY_NAME,
    settingsNs: SETTINGS_NS,
    baseURL: () => config.baseURL,
    relayBaseURL,
    apiKey: resolveApiKey,
    enabled: () => config.enabledModels.get(),
    catalogTtlMs: () => config.catalogTtlMs,
    defaultContextWindow: () => config.defaultContextWindow,
    // The page's meta overrides win per member; the operator's entry is the
    // base, so an untouched member still applies.
    modelOverride: (model) => {
      const base = config.modelOverrides[model]
      const page = config.modelMeta.get()[model]
      if (base === undefined && page === undefined) return undefined
      return { ...base, ...page }
    },
    // The adapter reads a message's images from here; without it a request
    // carrying one fails loudly instead of arriving as text only.
    attachments: () => ctx.get('attachments') as ImageSource | undefined,
    imagePolicy: () => ({ maxEdge: config.imageMaxEdge, maxBytes: config.imageMaxBytes }),
    antiDegrade: () => config.antiDegrade.get(),
    billing: () => billing,
    privacy: () => privacy,
    groups: () => preferences,
    preferredGroups: () => config.preferredGroups.get(),
    serviceTiers: () => tiers,
    parentSession: parentSessionOf,
  })
  // The whitelist lives in this plugin's own profile entry, so a save is an
  // ordinary Settings write: it persists in the profile patch and the Loader
  // commits the volatile field into this already-running fiber.
  const whitelist = new NearTokenWhitelist({
    enabled: () => config.enabledModels.get(),
    meta: () => config.modelMeta.get(),
    routes: () => provider.fullCatalog(),
    // The id of this plugin's own row: the bundle patch inserts it under this
    // name, and Settings addresses configuration by that row id.
    entryId: SETTINGS_NS,
    settings: () => ctx.get('settings') as WhitelistSettings | undefined,
  })
  const images = new NearTokenImageClient({
    baseURL: relayBaseURL,
    apiKey: resolveApiKey,
    routes: async () => await provider.fullCatalog(),
    timeoutMs: () => config.imageTimeoutMs,
    billing: () => billing,
  })
  const imageSettings = new NearTokenImageSettings({
    stored: () => config.imageGeneration.get(),
    catalog: async () => imageCatalog(await provider.fullCatalog()),
    entryId: SETTINGS_NS,
    settings: () => ctx.get('settings') as WhitelistSettings | undefined,
  })
  // The four write paths below are the ones both surfaces share: the HTTP routes
  // behind the settings page and the native panels the App draws. They live here
  // as plain functions so a native panel and the page cannot drift apart.
  /** The stored whitelist, and the route re-announced so every model list refetches. */
  const saveModels = async (
    enabled: readonly string[],
    meta?: Readonly<Record<string, NearTokenModelMeta>>,
  ): Promise<void> => {
    await whitelist.save(enabled, meta)
    provider.refresh()
  }
  /** The endpoint switches, as both surfaces read them. */
  const link = (): NearTokenLinkState => ({
    direct: config.directLink.get(),
    baseURL: config.baseURL,
    directBaseURL: config.directEndpoint,
    custom: config.customEndpoint.get().enabled,
    customBaseURL: config.customEndpoint.get().url,
    customSwitch: config.seatCustomSwitch.get(),
  })
  // The switches are ordinary Settings writes of the volatile fields, exactly
  // like the whitelist: the Loader commits them into this running fiber, so the
  // next `/v1` request already leaves from the chosen origin. A patch naming only
  // one field leaves the other's stored value alone.
  const saveLink = async (patch: NearTokenLinkPatch): Promise<void> => {
    const settings = ctx.get('settings') as WhitelistSettings | undefined
    if (settings === undefined) {
      throw new Error('neartoken: the endpoint switches need the settings service')
    }
    const update: Record<string, unknown> = {}
    if (patch.direct !== undefined) update.directLink = patch.direct
    if (patch.customSwitch !== undefined) update.seatCustomSwitch = patch.customSwitch
    if (patch.custom !== undefined || patch.endpoint !== undefined) {
      const stored = config.customEndpoint.get()
      const next = { enabled: patch.custom ?? stored.enabled, url: (patch.endpoint ?? stored.url).trim() }
      // A switch onto an address nobody typed would send every request to no
      // origin at all, so it is refused here where the reader can fix it.
      if (next.enabled && next.url === '') {
        throw new Error('自定义端点地址还没填，请先在 NearToken 设置页填写地址')
      }
      update.customEndpoint = next
    }
    await settings.update(SETTINGS_NS, update)
  }
  /**
   * Persist one model's preferred group reference (`"#3"`) in the profile config
   * so future conversations selecting that model start on the user's choice.
   * @param model - the bare model name.
   * @param groupRef - NearToken's stable ASCII reference for the picked group.
   */
  const savePreferredGroup = async (model: string, groupRef: string | undefined): Promise<void> => {
    if (groupRef === undefined || groupRef === '') return
    const settings = ctx.get('settings') as WhitelistSettings | undefined
    if (settings === undefined) {
      ctx.logger.warn('neartoken: preferredGroups needs the settings service to persist')
      return
    }
    const stored = config.preferredGroups.get()
    if (stored[model] === groupRef) return
    await settings.update(SETTINGS_NS, {
      preferredGroups: { ...stored, [model]: groupRef },
    })
  }
  /**
   * The group one conversation routes through, with every group the model
   * offers. The model menu draws its whole group level from this one answer,
   * and the request path reads the same store, so a menu never shows a group
   * the next request would not reach.
   * @param session - the conversation the menu belongs to.
   * @param model - the bare model name, or an id that still names a group.
   * @returns the choice, the catalog's fallback, and every group offering it.
   */
  const groupState = async (session: string, model: string): Promise<NearTokenGroupState> => {
    const bare = decodeRoute(model).model
    const offerings = (await provider.catalog()).filter(route => route.model === bare)
    const { groups, ratios } = groupOffers(offerings)
    // The same rule the request path uses: the session (or ancestor) choice,
    // then the saved model-level preferred ref, then the catalog's first row.
    const stored = resolveLineageChoice(lineageOf(session), id => preferences.peekChoice(id))
    const match = resolvePreferredOffering(offerings, stored, config.preferredGroups.get()[bare])
    return {
      session,
      model: bare,
      group: match?.route.group ?? '',
      // The first offering answering is the fallback, not a choice: the row
      // says so rather than claiming a group nobody picked.
      chosen: match !== undefined && match.reason !== 'first',
      groups,
      ratios,
    }
  }
  /**
   * Store one conversation's group choice, and update the model's preferred ref
   * unless this call is an automatic migration (`remember: false`).
   * @param patch - the conversation, the model, the group, and whether to remember it.
   * @returns the refusal message, or nothing once the choice was stored.
   */
  const saveGroup = async (patch: NearTokenGroupPatch): Promise<{ readonly message: string } | undefined> => {
    const bare = decodeRoute(patch.model).model
    const offerings = (await provider.catalog()).filter(route => route.model === bare)
    // A group the model does not offer would route every later request to no
    // offering at all, so the refusal lands here where the menu can show it.
    const picked = offerings.find(route => route.group === patch.group)
    if (picked === undefined) {
      return { message: `${patch.model} 没有「${patch.group}」这个分组` }
    }
    // The reference rides along with the name: NearToken keeps it across a
    // rename, so a renamed group keeps this conversation instead of dropping it
    // onto whatever the catalog happens to list first.
    await preferences.set(patch.session, patch.group, picked.groupRef)
    if (patch.remember !== false) await savePreferredGroup(bare, picked.groupRef)
    return undefined
  }
  /**
   * The service tier one conversation asks the site for on a GPT model.
   * @param session - the conversation the menu belongs to.
   * @param model - the bare model name, or an id that still names a group.
   * @returns the choice in use, and whether the conversation made it.
   */
  const serviceTierState = async (session: string, model: string): Promise<NearTokenServiceTierState> => {
    const bare = decodeRoute(model).model
    const stored = resolveLineageChoice(lineageOf(session), id => tiers.peek(id))
    const usable = isGptModel(bare) && isServiceTier(stored)
    return {
      session,
      model: bare,
      tier: usable && stored !== undefined ? stored : 'default',
      chosen: usable && stored !== undefined && stored !== 'default',
    }
  }
  /**
   * Store one conversation's service tier.
   * @param patch - the conversation, the model, and the tier to ask for.
   * @returns the refusal message, or nothing once the choice was stored.
   */
  const saveServiceTier = async (
    patch: NearTokenServiceTierPatch,
  ): Promise<{ readonly message: string } | undefined> => {
    const bare = decodeRoute(patch.model).model
    // The level exists for the GPT family only: a tier stored for any other
    // model is a field no request of that model could carry.
    if (!isGptModel(bare)) return { message: `${bare} 不是 GPT 模型，没有服务等级` }
    // The default tier is the absence of the field, so clearing the row is
    // exactly what picking it means.
    if (patch.tier === 'default') {
      await tiers.clear(patch.session)
      return undefined
    }
    await tiers.set(patch.session, patch.tier)
    return undefined
  }
  /** The masking switch, its buckets, and what one conversation sent masked. */
  const privacyState = (sessionId: string | undefined): NearTokenPrivacyState => {
    const stored = config.privacy.get()
    const report = privacy.report(sessionId)
    return {
      enabled: stored.enabled,
      secrets: stored.secrets,
      personal: stored.personal,
      paths: stored.paths,
      words: stored.words,
      allow: stored.allow,
      total: report.total,
      byKind: report.byKind,
    }
  }
  // One Settings write for the whole group: the fields a patch leaves out keep
  // their stored value, so a switch never rewrites the rule buckets beside it.
  const savePrivacy = async (patch: NearTokenPrivacyPatch): Promise<void> => {
    const settings = ctx.get('settings') as WhitelistSettings | undefined
    if (settings === undefined) {
      throw new Error('neartoken: the masking switch needs the settings service')
    }
    const stored = config.privacy.get()
    await settings.update(SETTINGS_NS, {
      privacy: {
        enabled: patch.enabled ?? stored.enabled,
        secrets: patch.secrets ?? stored.secrets,
        personal: patch.personal ?? stored.personal,
        paths: patch.paths ?? stored.paths,
        words: patch.words ?? stored.words,
        allow: patch.allow ?? stored.allow,
      },
    })
  }
  /** The Gemini-4 anti-degradation switch, as both surfaces read it. */
  const guard = (): NearTokenGuardState => ({ enabled: config.antiDegrade.get() })
  // The same Settings write as the long-connection switch: the next Gemini-4
  // request already carries the Chinese guidance.
  const saveGuard = async (enabled: boolean): Promise<void> => {
    const settings = ctx.get('settings') as WhitelistSettings | undefined
    if (settings === undefined) {
      throw new Error('neartoken: the anti-degradation switch needs the settings service')
    }
    await settings.update(SETTINGS_NS, { antiDegrade: enabled })
  }
  // Mounting the tool IS the switch: a profile that turned image generation off
  // never shows the model a tool whose every call would be refused. A save runs
  // this again from the running plugin, the same way a whitelist save re-announces
  // the route, rather than remounting the whole entry.
  let syncImageTool = (): void => {
    // No tool service in this composition: the setting stays stored and unused.
  }
  ctx.inject(['tools', 'attachments'], (toolCtx) => {
    let registered: (() => void) | undefined
    const sync = (): void => {
      if (config.imageGeneration.get().enabled) {
        if (registered !== undefined) return
        registered = toolCtx.effect(() => registerGenerateImageTool(toolCtx, {
          settings: () => config.imageGeneration.get(),
          client: images,
          timeoutMs: () => config.imageTimeoutMs,
        }), 'neartoken: generate_image')
        return
      }
      if (registered === undefined) return
      registered()
      registered = undefined
    }
    syncImageTool = sync
    sync()
  })
  // The audio reader needs the same two services: the store it commits clips
  // to and the tool roster it hangs on. The route gate runs per call.
  ctx.inject(['tools', 'attachments'], (toolCtx) => {
    toolCtx.effect(() => registerReadAudioTool(toolCtx), 'neartoken: read_audio')
  })
  // The Exa tools are billed per call, and both the switch and the group they
  // bill to are settings, so the client reads them at call time instead of
  // freezing them at mount.
  const exa = new NearTokenExaClient({
    baseURL: relayBaseURL,
    apiKey: resolveApiKey,
    routes: async () => await provider.fullCatalog(),
    timeoutMs: () => config.exaSearch.get().timeoutMs,
  })
  ctx.inject(['tools'], (toolCtx) => {
    // Mounting the tools IS the switch, exactly as for generate_image: a profile
    // that turned web search off never shows the model a tool whose every call
    // would be refused.
    let registered: (() => void) | undefined
    const syncExa = (): void => {
      if (config.exaSearch.get().enabled) {
        if (registered !== undefined) return
        registered = toolCtx.effect(() => registerExaTools(toolCtx, {
          settings: () => config.exaSearch.get(),
          client: exa,
          timeoutMs: () => config.exaSearch.get().timeoutMs,
        }), 'neartoken: exa_search and exa_fetch')
        return
      }
      if (registered === undefined) return
      registered()
      registered = undefined
    }
    syncExa()
  })
  // Mounting the `spotlight` tool IS the switch (same lifecycle as generate_image):
  // when enabled, the model gets the `spotlight` tool + system-prompt guidance to
  // query large files / spilled outputs explicitly with a concrete `query`.
  const spotlightTraces = new SpotlightTraceStore()
  const spotlightClient = new NearTokenSpotlightClient({
    baseURL: relayBaseURL,
    apiKey: resolveApiKey,
    routes: async () => await provider.fullCatalog(),
    timeoutMs: () => config.spotlight.get().timeoutMs,
  })
  const readSpotlightSettings = (): NearTokenSpotlightSettings => {
    const raw = config.spotlight.get()
    return {
      ...raw,
      thinking: normalizeSpotlightThinking(raw.thinking) ?? 'med',
      budgetChars: typeof raw.budgetChars === 'number' && Number.isFinite(raw.budgetChars) && raw.budgetChars >= 400
        ? Math.trunc(raw.budgetChars)
        : 3_000,
    }
  }
  let syncSpotlightTool = (): void => {
    // No tool service in this composition: setting stays stored and unused.
  }
  ctx.inject(['tools'], (toolCtx) => {
    let registered: (() => void) | undefined
    const sync = (): void => {
      if (readSpotlightSettings().enabled) {
        if (registered !== undefined) return
        registered = toolCtx.effect(() => registerSpotlightTool(toolCtx, {
          settings: readSpotlightSettings,
          client: spotlightClient,
          traces: spotlightTraces,
        }), 'neartoken: spotlight')
        return
      }
      if (registered === undefined) return
      registered()
      registered = undefined
    }
    syncSpotlightTool = sync
    sync()
  })
  const spotlightState = async (): Promise<NearTokenSpotlightState> => {
    const current = readSpotlightSettings()
    const routes = await provider.fullCatalog().catch(() => [])
    return {
      ...current,
      models: spotlightCatalogModels(routes),
    }
  }
  const saveSpotlight = async (patch: NearTokenSpotlightPatch): Promise<void> => {
    const settings = ctx.get('settings') as WhitelistSettings | undefined
    if (settings === undefined) {
      throw new Error('neartoken: spotlight settings need the settings service')
    }
    const current = readSpotlightSettings()
    await settings.update(SETTINGS_NS, {
      spotlight: {
        enabled: patch.enabled ?? current.enabled,
        showVisualization: patch.showVisualization ?? current.showVisualization,
        model: patch.model ?? current.model,
        group: patch.group ?? current.group,
        thinking: normalizeSpotlightThinking(patch.thinking) ?? current.thinking,
        budgetChars: patch.budgetChars ?? current.budgetChars,
        minChars: patch.minChars ?? current.minChars,
        timeoutMs: patch.timeoutMs ?? current.timeoutMs,
      },
    })
    syncSpotlightTool()
  }
  // A finished authorization is the moment the route appears: the site just
  // minted the key for this plugin, so the provider can serve immediately.
  const account = new NearTokenAccount(ctx, {
    baseURL: () => config.baseURL,
    apiKeyRef: () => config.apiKeyEnv,
  }, () => {
    billing?.reset()
    provider.mount()
  })
  // Receipt reads that fall close together leave as one batch request.
  const receipts = new ReceiptBatcher({
    batch: (key, ids) => account.receipts(key, ids),
    single: (key, id) => account.receipt(key, id),
  })
  billing = new SessionBilling(ctx, {
    baseURL: () => config.baseURL,
    readKey: () => account.storedKey(),
    fetchReceipt: (key, requestId) => receipts.request(key, requestId),
    noteRemaining: remaining => { void account.noteRemaining(remaining) },
    formatCost: quota => account.formatCost(quota),
    balance: () => account.balance,
  })
  // The card's money facts would otherwise freeze at the moment of
  // authorization: the wallet read keeps balance, spent quota, and the
  // per-group vouchers live while a key is stored.
  account.startWalletRefresh()
  // The route follows the stored key, not the other way round: mounting it for
  // an account with no key would advertise models whose every call fails.
  const sync = (): void => {
    void account.configured().then((configured) => {
      if (configured) provider.mount()
      else provider.unmount()
    }, (error: unknown) => {
      ctx.logger.warn('neartoken: could not read the stored API key', error)
    })
  }
  sync()
  // The credential store may activate after this plugin does; the first read
  // would then see no key and leave the route unmounted for the whole process.
  // Re-reading once the service exists costs nothing and removes that ordering
  // dependency.
  ctx.inject(['credentials'], () => { sync() })
  // Without a web server there is no settings page to sign in from; the route
  // still serves an exported key from the launching environment.
  ctx.inject(['webServer'], (webCtx) => {
    registerNearTokenRoutes(webCtx, {
      account,
      onDisconnect: () => {
        billing?.reset()
        provider.unmount()
      },
      billing: (query) => billing.view(query),
      // The page cannot open the user's browser by itself: a window it opens
      // stays inside the shell hosting it (a desktop build opens another app
      // window, macOS may refuse outright). The Host is a process on the user's
      // machine, so the platform launcher is asked here.
      openInBrowser: openInSystemBrowser,
      models: () => whitelist.state(),
      // A save changes what `listModels` answers, and a browser only refetches
      // after `llm/adapters-updated` — so the route is re-announced by the shared
      // write path. Doing it from the route (not from a listener) keeps the
      // ordering obvious: the stored list is the one the next fetch sees.
      saveModels,
      // The usage overview reads with the same stored key the wallet uses, so a
      // window never costs the page a second credential path.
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
      // The catalog is the authority on which models and groups a save may
      // name, so the body is checked against the same load the tool calls from.
      saveImages: async (body) => {
        const patch = parseImagePatch(body, (await imageSettings.state()).models)
        if (patch === undefined) {
          return { message: '图像模型或分组不在站点当前的图像清单里' }
        }
        await imageSettings.save(patch)
        syncImageTool()
        return undefined
      },
      spotlight: spotlightState,
      saveSpotlight,
      probeSpotlight: (model, group) => spotlightClient.probe(
        model ?? config.spotlight.get().model,
        group ?? config.spotlight.get().group,
        true,
      ),
      spotlightTrace: (callId) => spotlightTraces.get(callId),
      spotlightRecentTraces: (sessionId, afterSeq) => spotlightTraces.recentSummaries(100, sessionId, afterSeq),
      spotlightTraceVersion: (sessionId) => spotlightTraces.versionFor(sessionId),
    })
  })
  // One session's own model switch, through the Host's Session controller: the
  // same call the composer's picker makes, so the native panel changes exactly
  // what the picker would. The service belongs to a plugin this one does not
  // require, so it is captured when it appears and the slice below is the only
  // shape read from it.
  let sessions: SessionModelSwitch | undefined
  ctx.inject(['sessionController'], (sessionCtx) => {
    sessions = (sessionCtx as unknown as { sessionController?: SessionModelSwitch }).sessionController
  })
  // The native half of the same plugin. The App draws these three panels from
  // JSON views over exactly the reads and writes the settings page already uses,
  // so one behaviour serves both surfaces; `registerDshGo` looks the bridge up
  // itself, because it exists only on hosts carrying dsh-go.
  const dshGo: DshGoDeps = {
    // The account is the settings page's own object: one wallet read, one
    // sign-in, one usage figure, whichever surface asked.
    account,
    // The same chat offerings the adapter advertises, in catalog order: the
    // panel is where one of them is picked, so it must not offer a route the
    // provider itself does not carry.
    catalog: () => provider.catalog(),
    link,
    saveLink,
    guard,
    saveGuard,
    preferredGroups: () => config.preferredGroups.get(),
    saveGroup: async (sessionId, model, group, remember = true) => {
      // The panel's groups come from the catalog it just drew, so the choice
      // needs no second validation here; a scope without a conversation
      // remembers nothing and still switches the model.
      if (sessionId === undefined) return
      const bare = decodeRoute(model).model
      const picked = (await provider.catalog()).find(route => route.model === bare && route.group === group)
      // The reference rides along exactly as it does from the settings page: a
      // renamed group then keeps this conversation where the panel put it.
      await preferences.set(sessionId, group, picked?.groupRef)
      if (remember) await savePreferredGroup(bare, picked?.groupRef)
    },
    selectModel: async (sessionId, selection) => {
      // A panel outside a conversation has no Session to change, and silently
      // doing nothing would look like a switch that did not stick.
      if (sessionId === undefined) throw new Error('neartoken: 请在对话里打开模型面板后再切换模型')
      const controller = sessions
      if (controller === undefined) {
        throw new Error('neartoken: 当前 Host 没有 sessionController 服务，无法切换会话模型')
      }
      await controller.selectModel({
        sessionId,
        provider: PROVIDER,
        model: selection.model,
        ...selection.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: selection.reasoningEffort },
      })
    },
  }
  registerDshGo(ctx, dshGo)
  // The whitelist field is what makes this entry configurable at all, and the
  // NearToken page renders it. Without this the shell would also offer a
  // generated form for the same entry.
  ctx.inject(['settings'], () => {
    const settings = ctx.get('settings') as SettingsPresentation | undefined
    if (settings === undefined) return
    ctx.effect(() => settings.configure({ auto: false }, ctx.fiber))
  })
}
