/**
 * The models route: one same-origin path carrying both halves of the whitelist
 * page — GET answers the catalog beside the stored list, POST stores a list
 * the page built. The fence, the method, the media type, and the body bound
 * are the same refusals the other routes make.
 *
 * The open route is covered here too: the page cannot launch the user's browser
 * itself, so the Host does it — and only ever for its own pending address.
 */
import { describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  AUTHORIZE_PATH, GROUP_PATH, GUARD_PATH, IMAGES_PATH, LINK_PATH, MODELS_PATH, OPEN_PATH, REFRESH_PATH, STATUS_PATH,
  SERVICE_TIER_PATH, TOPUP_PATH, USAGE_PATH,
} from '../protocol.ts'
import type {
  NearTokenGroupPatch, NearTokenGuardState, NearTokenImagesState, NearTokenLinkPatch, NearTokenLinkState,
  NearTokenModelsState, NearTokenPrivacyState, NearTokenServiceTierPatch, NearTokenStatus, NearTokenUsageState,
} from '../protocol.ts'
import { registerNearTokenRoutes } from './routes.ts'
import { NearTokenTopupError, type NearTokenTopupInfo } from './topup.ts'
import type { NearTokenAccount } from './account.ts'
import type { NearTokenRouteDeps } from './routes.ts'

/** The catalog the state route answers. */
const STATE: NearTokenModelsState = {
  models: [{ model: 'glm-5.3', groups: [{ group: 'default', ratio: '2x' }] }],
  enabled: [],
  meta: {},
}

/** The picture catalog the image route answers. */
const IMAGES: NearTokenImagesState = {
  enabled: true,
  models: [{ model: 'gpt-image-2.5-flare', channel: 'images', groups: [{ group: 'promo', ratio: '0.8x' }] }],
  selection: { 'gpt-image-2.5-flare': 'promo' },
}

/** The endpoint switches the link route answers. */
const LINK: NearTokenLinkState = {
  direct: false,
  baseURL: 'https://site.example',
  directBaseURL: 'https://direct.site.example',
  custom: false,
  customBaseURL: '',
  customSwitch: true,
}

/** The anti-degradation switch the guard route answers. */
const GUARD: NearTokenGuardState = { enabled: false }

/** The masking state the privacy route answers. */
const PRIVACY: NearTokenPrivacyState = {
  enabled: true,
  secrets: true,
  personal: true,
  paths: false,
  words: [],
  allow: [],
  total: 3,
  byKind: { EMAIL: 3 },
}

/** The usage window the usage route answers. */
const USAGE: NearTokenUsageState = {
  available: true,
  range: 'day',
  start: 1_700_000_000,
  end: 1_700_086_400,
  bucketSeconds: 3600,
  currency: '￥',
  spent: '￥2.50',
  balance: '￥88.48',
  tokens: 123_456,
  models: [{ model: 'glm-5.3', tokens: 123_456, cost: 2.5 }],
  buckets: [{ timestamp: 1_700_000_000, models: [{ model: 'glm-5.3', tokens: 123_456, cost: 2.5 }] }],
}

/** One recorded answer. */
interface Answer {
  status: number
  headers: Record<string, string>
  body: string
}

/**
 * Build a request with an optional JSON body.
 * @param method - the HTTP method.
 * @param body - the raw body, or undefined for none.
 * @param contentType - the request's content type.
 * @returns the request, iterable the way the route reads it.
 */
function request(method: string, body?: string, contentType = 'application/json'): IncomingMessage {
  const chunks = body === undefined ? [] : [Buffer.from(body, 'utf8')]
  return {
    method,
    headers: body === undefined ? {} : { 'content-type': contentType },
    async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk },
    resume() {},
  } as unknown as IncomingMessage
}

/**
 * Register the routes over a fake web server and drive one of them.
 * @param deps - the route's collaborators.
 * @returns the answer of one request against `path`.
 */
function routesOver(deps: Partial<NearTokenRouteDeps> = {}): {
  answer: (path: string, req: IncomingMessage) => Promise<Answer>
  saves: { enabled: readonly string[]; meta: unknown }[]
  imageSaves: unknown[]
  linkSaves: NearTokenLinkPatch[]
  guardSaves: boolean[]
  groupSaves: NearTokenGroupPatch[]
  tierSaves: NearTokenServiceTierPatch[]
  opened: string[]
} {
  const handlers = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>()
  const saves: { enabled: readonly string[]; meta: unknown }[] = []
  const imageSaves: unknown[] = []
  const linkSaves: NearTokenLinkPatch[] = []
  const guardSaves: boolean[] = []
  const groupSaves: NearTokenGroupPatch[] = []
  const tierSaves: NearTokenServiceTierPatch[] = []
  const opened: string[] = []
  const ctx = {
    effect: (register: () => unknown) => register(),
    get: () => undefined,
    inject: () => {},
    webServer: {
      register(route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) {
        handlers.set(route.path, route.handler)
        return () => { handlers.delete(route.path) }
      },
    },
  } as unknown as Context
  registerNearTokenRoutes(ctx, {
    account: {} as NearTokenAccount,
    onDisconnect: () => {},
    models: async () => STATE,
    saveModels: async (enabled, meta) => { saves.push({ enabled, meta }) },
    images: async () => IMAGES,
    saveImages: async (body) => { imageSaves.push(body); return undefined },
    link: () => LINK,
    saveLink: async (patch) => { linkSaves.push(patch) },
    guard: () => GUARD,
    saveGuard: async (enabled) => { guardSaves.push(enabled) },
  group: async (session, model) => ({ session, model, group: 'default', chosen: false, groups: ['default'], ratios: {} }),
    saveGroup: async (patch) => { groupSaves.push(patch); return undefined },
    serviceTier: async (session, model) => ({ session, model, tier: 'default', chosen: false }),
    saveServiceTier: async (patch) => { tierSaves.push(patch); return undefined },
    privacy: () => PRIVACY,
    savePrivacy: async () => undefined,
    usage: async (range) => ({ ...USAGE, range }),
    topupInfo: async () => OFFER,
    createTopup: async () => ({ tradeNo: 'DSH1NOA1', payUrl: '/dsh/pay?trade_no=DSH1NOA1&sig=s' }),
    baseURL: () => 'https://site.example',
    openInBrowser: async (address) => { opened.push(address) },
    ...deps,
  })
  return {
    saves,
    imageSaves,
    linkSaves,
    guardSaves,
    groupSaves,
    tierSaves,
    opened,
    async answer(path, req) {
      const handler = handlers.get(path)
      if (handler === undefined) throw new Error(`no route ${path}`)
      const answer: Answer = { status: 0, headers: {}, body: '' }
      const res = {
        statusCode: 0,
        setHeader(name: string, value: string) { answer.headers[name] = value },
        end(chunk?: string) {
          answer.status = res.statusCode
          answer.body = chunk ?? ''
        },
      } as unknown as ServerResponse
      await handler(req, res)
      return answer
    },
  }
}



/** The top-up offer the card draws. */
const OFFER: NearTokenTopupInfo = {
  enabled: true,
  minTopup: 10,
  amountOptions: [10, 50],
  methods: [{ type: 'alipay', name: '支付宝' }],
}

/** The state the refresh route answers with. */
const STATUS: NearTokenStatus = {
  configured: true,
  baseURL: 'https://site.example',
  tokenName: 'DSH',
  account: { username: 'ada', displayName: 'Ada', group: 'default', balance: '$1.00', used: '$0.20' },
}

describe('POST /neartoken/refresh', () => {
  it('re-reads the wallet, then answers the state the status route serves', async () => {
    const calls: string[] = []
    const account = {
      refreshWallet: async () => { calls.push('refresh') },
      status: async () => { calls.push('status'); return STATUS },
    } as unknown as NearTokenAccount
    const { answer } = routesOver({ account })
    const { status, body, headers } = await answer(REFRESH_PATH, request('POST'))
    expect(status).toBe(200)
    expect(headers['cache-control']).toBe('no-store')
    // Read first, answer second: the numbers in the answer are the fresh ones.
    expect(calls).toEqual(['refresh', 'status'])
    expect(JSON.parse(body)).toEqual(STATUS)
  })

  it('refuses a method it does not serve', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(REFRESH_PATH, request('GET'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('POST')
  })
})

describe('POST /neartoken/authorize', () => {
  /**
   * @param starts - collects the invite code each start carried.
   * @returns an account stand-in that issues one fixed authorization.
   */
  function accountRecording(starts: (string | undefined)[]): NearTokenAccount {
    return {
      async begin(affiliateCode?: string) {
        starts.push(affiliateCode)
        return {
          status: 'pending' as const,
          pending: {
            userCode: 'K7QM-3XPD',
            verificationUri: 'https://site.example/dsh/device',
            verificationUriComplete: 'https://site.example/dsh/device?user_code=K7QM-3XPD',
            expiresAt: 1,
          },
        }
      },
    } as unknown as NearTokenAccount
  }

  it('forwards the invite code the page carried', async () => {
    const starts: (string | undefined)[] = []
    const { answer } = routesOver({ account: accountRecording(starts) })
    const { status, body } = await answer(AUTHORIZE_PATH, request('POST', JSON.stringify({ affCode: ' aB3d ' })))
    expect(status).toBe(200)
    expect(JSON.parse(body).status).toBe('pending')
    expect(starts).toEqual(['aB3d'])
  })

  it('starts without a body, and therefore without a code', async () => {
    const starts: (string | undefined)[] = []
    const { answer } = routesOver({ account: accountRecording(starts) })
    const { status } = await answer(AUTHORIZE_PATH, request('POST'))
    expect(status).toBe(200)
    expect(starts).toEqual([undefined])
  })

  it('drops a code that is not one instead of refusing the start', async () => {
    const starts: (string | undefined)[] = []
    const { answer } = routesOver({ account: accountRecording(starts) })
    const { status } = await answer(AUTHORIZE_PATH, request('POST', JSON.stringify({ affCode: 'ab&aff=evil' })))
    expect(status).toBe(200)
    expect(starts).toEqual([undefined])
  })

  it('refuses a method it does not serve', async () => {
    const { answer } = routesOver({ account: accountRecording([]) })
    const { status, headers } = await answer(AUTHORIZE_PATH, request('GET'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('POST')
  })
})

describe('GET /neartoken/models', () => {
  it('answers the catalog beside the stored whitelist', async () => {
    const { answer } = routesOver()
    const { status, body, headers } = await answer(MODELS_PATH, request('GET'))
    expect(status).toBe(200)
    expect(headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body)).toEqual(STATE)
  })

  it('refuses a method it does not serve', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(MODELS_PATH, request('DELETE'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('GET, POST')
  })
})

describe('POST /neartoken/models', () => {
  it('stores the list the page sent', async () => {
    const { answer, saves } = routesOver()
    const { status } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: [' glm-5.3 ', 'glm-5.3'] })))
    expect(status).toBe(200)
    expect(saves).toEqual([{ enabled: ['glm-5.3'], meta: undefined }])
  })

  it('stores an empty list, which shows every model again', async () => {
    const { answer, saves } = routesOver()
    await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: [] })))
    expect(saves).toEqual([{ enabled: [], meta: undefined }])
  })

  it('refuses a body whose enabled member is not a list of model names', async () => {
    const { answer, saves } = routesOver()
    const { status, body } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: 'glm-5.3' })))
    expect(status).toBe(400)
    expect(JSON.parse(body).code).toBe('bad-request')
    expect(saves).toEqual([])
  })

  it('stores the meta overrides the page sent beside the list', async () => {
    const { answer, saves } = routesOver()
    const meta = { 'glm-5.3': { contextWindow: 500_000, input: ['text', 'image'] } }
    const { status } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: ['glm-5.3'], meta })))
    expect(status).toBe(200)
    expect(saves).toEqual([{ enabled: ['glm-5.3'], meta: { 'glm-5.3': { contextWindow: 500_000, input: ['text', 'image'] } } }])
  })

  it('keeps the stored overrides when the body names none', async () => {
    const { answer, saves } = routesOver()
    // The whitelist autosaves without meta; such a save must not erase what
    // the meta editor wrote.
    const { status } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: ['glm-5.3'] })))
    expect(status).toBe(200)
    expect(saves).toEqual([{ enabled: ['glm-5.3'], meta: undefined }])
  })

  it('refuses a body whose meta member is not per-model facts', async () => {
    const { answer, saves } = routesOver()
    const { status, body } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: [], meta: { m: { contextWindows: 5 } } })))
    expect(status).toBe(400)
    expect(JSON.parse(body).code).toBe('bad-request')
    expect(saves).toEqual([])
  })

  it('refuses a body that is not JSON, without reaching the save', async () => {
    const { answer, saves } = routesOver()
    const { status } = await answer(MODELS_PATH, request('POST', 'not json'))
    expect(status).toBe(400)
    expect(saves).toEqual([])
  })

  it('refuses a content type it does not read', async () => {
    const { answer, saves } = routesOver()
    const { status } = await answer(MODELS_PATH, request('POST', '{}', 'text/plain'))
    expect(status).toBe(415)
    expect(saves).toEqual([])
  })

  it('reports a refused save instead of pretending it stored the list', async () => {
    const { answer } = routesOver({ saveModels: async () => { throw new Error('no profile entry') } })
    const { status, body } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: [] })))
    expect(status).toBe(500)
    expect(JSON.parse(body).code).toBe('internal')
    expect(JSON.parse(body).message).toContain('no profile entry')
  })
})

describe('the link route', () => {
  it('answers the switch beside both origins it chooses between', async () => {
    const { answer } = routesOver()
    const { status, body } = await answer(LINK_PATH, request('GET'))
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual(LINK)
  })

  it('forwards the state the picker asked for', async () => {
    const { answer, linkSaves } = routesOver()
    const { status } = await answer(LINK_PATH, request('POST', JSON.stringify({ direct: true })))
    expect(status).toBe(200)
    expect(linkSaves).toEqual([{ direct: true }])
  })

  it('forwards a custom endpoint beside the switch, trimmed', async () => {
    const { answer, linkSaves } = routesOver()
    const { status } = await answer(LINK_PATH, request('POST', JSON.stringify({
      custom: true, endpoint: ' https://api.example/v1 ',
    })))
    expect(status).toBe(200)
    expect(linkSaves).toEqual([{ custom: true, endpoint: 'https://api.example/v1' }])
  })

  it('forwards the seat custom-endpoint switch the settings page moved', async () => {
    const { answer, linkSaves } = routesOver()
    const { status } = await answer(LINK_PATH, request('POST', JSON.stringify({ customSwitch: false })))
    expect(status).toBe(200)
    expect(linkSaves).toEqual([{ customSwitch: false }])
  })

  it('keeps the fields a patch leaves out untouched', async () => {
    const { answer, linkSaves } = routesOver()
    await answer(LINK_PATH, request('POST', JSON.stringify({ custom: false })))
    expect(linkSaves).toEqual([{ custom: false }])
  })

  it('refuses an address that is not an http(s) origin', async () => {
    const { answer, linkSaves } = routesOver()
    for (const endpoint of ['ftp://api.example', 'api.example', 'https://']) {
      const { status, body } = await answer(LINK_PATH, request('POST', JSON.stringify({ endpoint })))
      expect(status).toBe(400)
      expect(JSON.parse(body)).toEqual({ code: 'bad-request', message: '自定义端点必须是 http(s) 地址' })
    }
    expect(linkSaves).toEqual([])
  })

  it('refuses a body that names nothing to store', async () => {
    const { answer, linkSaves } = routesOver()
    const { status, body } = await answer(LINK_PATH, request('POST', JSON.stringify({})))
    expect(status).toBe(400)
    expect(JSON.parse(body)).toEqual({ code: 'bad-request', message: '请求里没有要保存的字段' })
    expect(linkSaves).toEqual([])
  })

  it('refuses a body that states no boolean', async () => {
    const { answer, linkSaves } = routesOver()
    const { status, body } = await answer(LINK_PATH, request('POST', JSON.stringify({ direct: 'yes' })))
    expect(status).toBe(400)
    expect(JSON.parse(body)).toEqual({ code: 'bad-request', message: 'direct 必须是布尔值' })
    expect(linkSaves).toEqual([])
  })

  it('reports a refused write instead of pretending the switch moved', async () => {
    const { answer } = routesOver({ saveLink: async () => { throw new Error('no settings service') } })
    const { status, body } = await answer(LINK_PATH, request('POST', JSON.stringify({ direct: true })))
    expect(status).toBe(500)
    expect(JSON.parse(body).code).toBe('internal')
    expect(JSON.parse(body).message).toContain('no settings service')
  })

  it('serves only GET and POST', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(LINK_PATH, request('DELETE'))
    expect(status).toBe(405)
    expect(headers['allow']).toBe('GET, POST')
  })
})

describe('the guard route', () => {
  it('answers the anti-degradation switch', async () => {
    const { answer } = routesOver()
    const { status, body } = await answer(GUARD_PATH, request('GET'))
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual(GUARD)
  })

  it('forwards the state the picker asked for', async () => {
    const { answer, guardSaves } = routesOver()
    const { status } = await answer(GUARD_PATH, request('POST', JSON.stringify({ enabled: true })))
    expect(status).toBe(200)
    expect(guardSaves).toEqual([true])
  })

  it('refuses a body that states no boolean', async () => {
    const { answer, guardSaves } = routesOver()
    const { status, body } = await answer(GUARD_PATH, request('POST', JSON.stringify({ enabled: 'on' })))
    expect(status).toBe(400)
    expect(JSON.parse(body)).toEqual({ code: 'bad-request', message: 'enabled 必须是布尔值' })
    expect(guardSaves).toEqual([])
  })

  it('reports a refused write instead of pretending the switch moved', async () => {
    const { answer } = routesOver({ saveGuard: async () => { throw new Error('no settings service') } })
    const { status, body } = await answer(GUARD_PATH, request('POST', JSON.stringify({ enabled: true })))
    expect(status).toBe(500)
    expect(JSON.parse(body).code).toBe('internal')
    expect(JSON.parse(body).message).toContain('no settings service')
  })

  it('serves only GET and POST', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(GUARD_PATH, request('DELETE'))
    expect(status).toBe(405)
    expect(headers['allow']).toBe('GET, POST')
  })
})

describe('the same-origin fence', () => {
  /**
   * Register the routes over a Host whose connection service answers one face.
   * @param connection - what `ctx.get('connection')` hands back.
   * @returns the registered handlers and the whitelist writes they made.
   */
  function fenced(connection: unknown): {
    handlers: Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>
    saves: { enabled: readonly string[]; meta: unknown }[]
  } {
    const handlers = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>()
    const ctx = {
      effect: (register: () => unknown) => register(),
      get: () => connection,
      inject: () => {},
      webServer: {
        register(route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) {
          handlers.set(route.path, route.handler)
          return () => { handlers.delete(route.path) }
        },
      },
    } as unknown as Context
    const saves: { enabled: readonly string[]; meta: unknown }[] = []
    registerNearTokenRoutes(ctx, {
      account: {} as NearTokenAccount,
      onDisconnect: () => {},
      models: async () => STATE,
      saveModels: async (enabled, meta) => { saves.push({ enabled, meta }) },
      images: async () => IMAGES,
      saveImages: async () => undefined,
      link: () => LINK,
      saveLink: async () => undefined,
      guard: () => GUARD,
      saveGuard: async () => undefined,
    group: async (session, model) => ({ session, model, group: 'default', chosen: false, groups: ['default'], ratios: {} }),
    saveGroup: async () => undefined,
    serviceTier: async (session, model) => ({ session, model, tier: 'default', chosen: false }),
    saveServiceTier: async () => undefined,
    privacy: () => PRIVACY,
      savePrivacy: async () => undefined,
      usage: async () => USAGE,
      topupInfo: async () => OFFER,
      createTopup: async () => ({ tradeNo: 'DSH1NOA1', payUrl: '/dsh/pay?trade_no=DSH1NOA1&sig=s' }),
      baseURL: () => 'https://site.example',
      openInBrowser: async () => {},
    })
    return { handlers, saves }
  }

  /** Drive one whitelist write and report the status it was answered with. */
  async function writeStatus(handlers: Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>): Promise<number> {
    const res = { statusCode: 0, setHeader() {}, end() {} } as unknown as ServerResponse
    await handlers.get(MODELS_PATH)?.(request('POST', JSON.stringify({ enabled: [] })), res)
    return res.statusCode
  }

  it('refuses every request the admitted connection refuses', async () => {
    const { handlers, saves } = fenced({ admit: () => ({ rejection: 403 }) })
    expect(await writeStatus(handlers)).toBe(403)
    expect(handlers.has(STATUS_PATH)).toBe(true)
    expect(saves).toEqual([])
  })

  it('serves the request the admitted connection assigns a Peer', async () => {
    const { handlers, saves } = fenced({ admit: () => ({ peer: {} }), requestRejection: () => 403 })
    expect(await writeStatus(handlers)).toBe(200)
    expect(saves).toEqual([{ enabled: [], meta: undefined }])
  })

  it('falls back to the origin fence on a Host that has no admit', async () => {
    const { handlers, saves } = fenced({ requestRejection: () => 401 })
    expect(await writeStatus(handlers)).toBe(401)
    expect(saves).toEqual([])
  })
})
describe('the models route body', () => {
  it('stores the list the page sent', async () => {
    const { answer, saves } = routesOver()
    const { status } = await answer(MODELS_PATH, request('POST', JSON.stringify({ enabled: ['glm-5.3'] })))
    expect(status).toBe(200)
    expect(saves).toEqual([{ enabled: ['glm-5.3'], meta: undefined }])
  })
})

describe('the images route', () => {
  it('answers the picture catalog beside the stored setting', async () => {
    const { answer } = routesOver()
    const { status, body } = await answer(IMAGES_PATH, request('GET'))
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual(IMAGES)
  })

  it('refuses a method it does not serve', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(IMAGES_PATH, request('DELETE'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('GET, POST')
  })

  it('hands the raw body to the store, which owns the catalog check', async () => {
    const { answer, imageSaves } = routesOver()
    const body = { enabled: true, models: { 'gpt-image-2.5-flare': 'promo' } }
    const { status } = await answer(IMAGES_PATH, request('POST', JSON.stringify(body)))
    expect(status).toBe(200)
    expect(imageSaves).toEqual([body])
  })

  it('refuses a body the catalog does not know', async () => {
    const { answer } = routesOver({ saveImages: async () => ({ message: '图像模型或分组不在站点当前的图像清单里' }) })
    const { status, body } = await answer(IMAGES_PATH, request('POST', JSON.stringify({ enabled: true, models: {} })))
    expect(status).toBe(400)
    expect(JSON.parse(body).message).toContain('图像清单')
  })

  it('reports a settings write that failed as a server failure', async () => {
    const { answer } = routesOver({ saveImages: async () => { throw new Error('no settings service') } })
    const { status, body } = await answer(IMAGES_PATH, request('POST', JSON.stringify({ enabled: true, models: {} })))
    expect(status).toBe(500)
    expect(JSON.parse(body).code).toBe('internal')
    expect(JSON.parse(body).message).toContain('no settings service')
  })
})

describe('POST /neartoken/open', () => {
  /** One authorization the page is waiting on. */
  const PENDING = {
    userCode: 'ABCD-EFGH',
    verificationUri: 'https://site/device',
    verificationUriComplete: 'https://site/device?code=ABCD-EFGH',
    expiresAt: Date.now() + 60_000,
  }

  /**
   * @param pending - the authorization the account reports.
   * @returns an account stand-in for the open route.
   */
  function accountWith(pending: typeof PENDING | undefined): NearTokenAccount {
    return {
      async status() {
        return {
          configured: false,
          baseURL: 'https://site',
          tokenName: 'dsh',
          ...pending === undefined ? {} : { pending },
        }
      },
    } as unknown as NearTokenAccount
  }

  it('launches the pending confirmation page in the user browser', async () => {
    const { answer, opened } = routesOver({ account: accountWith(PENDING) })
    const { status } = await answer(OPEN_PATH, request('POST'))
    expect(status).toBe(200)
    expect(opened).toEqual([PENDING.verificationUriComplete])
  })

  it('refuses when no authorization is running', async () => {
    const { answer, opened } = routesOver({ account: accountWith(undefined) })
    const { status, body } = await answer(OPEN_PATH, request('POST'))
    expect(status).toBe(409)
    expect(JSON.parse(body).code).toBe('no-authorization')
    expect(opened).toEqual([])
  })

  it('reports a launcher the platform refused', async () => {
    const { answer } = routesOver({
      account: accountWith(PENDING),
      openInBrowser: async () => { throw new Error('当前平台 aix 没有已知的浏览器打开方式') },
    })
    const { status, body } = await answer(OPEN_PATH, request('POST'))
    expect(status).toBe(500)
    expect(JSON.parse(body).code).toBe('internal')
    expect(JSON.parse(body).message).toContain('当前平台 aix 没有已知的浏览器打开方式')
  })

  it('refuses a method it does not serve', async () => {
    const { answer, opened } = routesOver({ account: accountWith(PENDING) })
    const { status, headers } = await answer(OPEN_PATH, request('GET'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('POST')
    expect(opened).toEqual([])
  })
})

describe('GET /neartoken/topup', () => {
  it('answers the site offer', async () => {
    const { answer } = routesOver()
    const { status, body, headers } = await answer(TOPUP_PATH, request('GET'))
    expect(status).toBe(200)
    expect(headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body)).toEqual(OFFER)
  })

  it('tells the page to reconnect when the key is not a device key', async () => {
    const { answer } = routesOver({
      topupInfo: async () => { throw new NearTokenTopupError('not-dsh', 'not a device key') },
    })
    const { status, body } = await answer(TOPUP_PATH, request('GET'))
    expect(status).toBe(409)
    expect(JSON.parse(body).code).toBe('not-dsh')
  })
})

describe('POST /neartoken/topup', () => {
  it('opens the checkout page in the system browser and answers the trade number', async () => {
    const { answer, opened } = routesOver()
    const { status, body } = await answer(TOPUP_PATH, request('POST', JSON.stringify({ amount: 50, paymentMethod: 'alipay' })))
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual({ ok: true, tradeNo: 'DSH1NOA1' })
    expect(opened).toEqual(['https://site.example/dsh/pay?trade_no=DSH1NOA1&sig=s'])
  })

  it('refuses a body without an amount', async () => {
    const { answer, opened } = routesOver()
    const { status } = await answer(TOPUP_PATH, request('POST', JSON.stringify({ paymentMethod: 'alipay' })))
    expect(status).toBe(400)
    expect(opened).toEqual([])
  })

  it('answers the refusal reason when the site rejects the order', async () => {
    const { answer } = routesOver({
      createTopup: async () => { throw new NearTokenTopupError('refused', 'Payment amount is too low') },
    })
    const { status, body } = await answer(TOPUP_PATH, request('POST', JSON.stringify({ amount: 50, paymentMethod: 'alipay' })))
    expect(status).toBe(409)
    expect(JSON.parse(body)).toEqual({ code: 'refused', message: 'Payment amount is too low' })
  })
})
describe('GET /neartoken/usage', () => {
  /**
   * Build a GET whose URL carries the query string the route reads.
   * @param search - the query string, '?' included, or '' for none.
   * @returns the request.
   */
  function usageRequest(search: string): IncomingMessage {
    return Object.assign(request('GET'), { url: `${USAGE_PATH}${search}` })
  }

  it('answers the window it was asked for', async () => {
    const { answer } = routesOver()
    const { status, body, headers } = await answer(USAGE_PATH, usageRequest('?range=month'))
    expect(status).toBe(200)
    expect(headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body).range).toBe('month')
  })

  it('reads no range as the day window', async () => {
    const { answer } = routesOver()
    const { status, body } = await answer(USAGE_PATH, usageRequest(''))
    expect(status).toBe(200)
    expect(JSON.parse(body).range).toBe('day')
  })

  it('refuses a window it does not serve, without calling the account', async () => {
    const { answer } = routesOver({ usage: async () => { throw new Error('must not be asked') } })
    const { status, body } = await answer(USAGE_PATH, usageRequest('?range=year'))
    expect(status).toBe(400)
    expect(JSON.parse(body).code).toBe('bad-request')
  })

  it('refuses a method it does not serve', async () => {
    const { answer } = routesOver()
    const { status, headers } = await answer(USAGE_PATH, request('POST'))
    expect(status).toBe(405)
    expect(headers.allow).toBe('GET')
  })
})

describe('a route whose handler throws', () => {
  it('answers the whole failure instead of the empty refusal the Host would send', async () => {
    // A thrown handler reaches the page as the Host's empty 400 — a status code
    // and nothing else. The routes publish the failure themselves so the reader
    // can see what broke where.
    const thrown = new TypeError("cannot read properties of undefined (reading 'configured')")
    const { answer } = routesOver({
      account: { status: async () => { throw thrown } } as unknown as NearTokenAccount,
    })
    const { status, body, headers } = await answer(STATUS_PATH, request('GET'))
    expect(status).toBe(500)
    expect(headers['content-type']).toContain('application/json')
    const published = JSON.parse(body) as { code: string; message: string }
    expect(published.code).toBe('internal')
    expect(published.message).toContain("TypeError: cannot read properties of undefined (reading 'configured')")
    // The stack is the part that says where it broke.
    expect(published.message).toMatch(/\n\s+at /)
  })

  it('keeps the cause chain under the failure it explains', async () => {
    const failure = new Error('could not read the stored key', { cause: new Error('ENOENT: no such file') })
    const { answer } = routesOver({
      account: { status: async () => { throw failure } } as unknown as NearTokenAccount,
    })
    const { status, body } = await answer(STATUS_PATH, request('GET'))
    expect(status).toBe(500)
    const published = JSON.parse(body) as { message: string }
    expect(published.message).toContain('could not read the stored key')
    expect(published.message).toContain('caused by:')
    expect(published.message).toContain('ENOENT: no such file')
  })

  it('renders a thrown value that is not an Error', async () => {
    const { answer } = routesOver({
      account: { status: async () => { throw 'the account refused' } } as unknown as NearTokenAccount,
    })
    const { body } = await answer(STATUS_PATH, request('GET'))
    expect(JSON.parse(body).message).toBe('the account refused')
  })
})

/**
 * The 0.2.3-alpha.3 Host splits connection's credential check into the
 * `connection.authentication` sub-service, and cordis resolves a member read
 * against the inject declaration of the context that read the service. This
 * boots the real cordis with that topology and drives the link route through
 * it: a fence read from the bare route scope used to throw on every request,
 * so each switch answered as a published failure instead of storing.
 */
describe('the fence against a Host carrying connection.authentication', () => {
  /** The sub-service the newer Host provides; consumers declare it in inject. */
  class Authentication extends Service {
    constructor(ctx: Context) { super(ctx, 'connection:authentication') }
    authenticate(): { peer: unknown } { return { peer: { id: 'browser' } } }
  }

  /** The connection service whose admit reads the sub-service through its ctx. */
  class Connection extends Service {
    private readonly authentication: { authenticate(): { peer: unknown } }
    constructor(ctx: Context) {
      super(ctx, 'connection')
      this.authentication = (ctx as Context & Record<'connection:authentication', { authenticate(): { peer: unknown } }>)['connection:authentication']
    }
    admit(): { peer: unknown } | { rejection: 401 | 403 | 409 } { return this.authentication.authenticate() }
  }

  /**
   * Register the routes over a real cordis root carrying the newer topology.
   * @param linkSaves - collects what the link route stores.
   * @returns the registered handler of the link path.
   */
  async function routesOverSubService(linkSaves: NearTokenLinkPatch[]): Promise<(req: IncomingMessage, res: ServerResponse) => Promise<void>> {
    const root = new Context()
    const handlers = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>()
    root.provide('webServer', {
      register(route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> }) {
        handlers.set(route.path, route.handler)
        return () => { handlers.delete(route.path) }
      },
    })
    root.plugin({
      apply(ctx: Context) {
        new Authentication(ctx)
        ctx.inject(['connection:authentication'], (scope: Context) => { new Connection(scope) })
      },
    })
    registerNearTokenRoutes(root, {
      account: {} as NearTokenAccount,
      onDisconnect: () => {},
      models: async () => STATE,
      saveModels: async () => {},
      images: async () => IMAGES,
      saveImages: async () => undefined,
      link: () => LINK,
      saveLink: async (patch) => { linkSaves.push(patch) },
      guard: () => GUARD,
      saveGuard: async () => {},
    group: async (session, model) => ({ session, model, group: 'default', chosen: false, groups: ['default'], ratios: {} }),
    saveGroup: async () => undefined,
    serviceTier: async (session, model) => ({ session, model, tier: 'default', chosen: false }),
    saveServiceTier: async () => undefined,
      privacy: () => PRIVACY,
      savePrivacy: async () => {},
      usage: async (range) => ({ ...USAGE, range }),
      topupInfo: async () => OFFER,
      createTopup: async () => ({ tradeNo: 'DSH1NOA1', payUrl: '/dsh/pay?trade_no=DSH1NOA1' }),
      baseURL: () => 'https://site.example',
      openInBrowser: async () => {},
    })
    // The inject scope binds once the services settle; a request the fence
    // answers before that is a refusal, not a crash.
    await new Promise((resolve) => setTimeout(resolve, 20))
    const handler = handlers.get(LINK_PATH)
    expect(handler).toBeDefined()
    return handler!
  }

  it('stores a switch posted through the scope that declares the sub-service', async () => {
    const linkSaves: NearTokenLinkPatch[] = []
    const handler = await routesOverSubService(linkSaves)
    const answer: Answer = { status: 0, headers: {}, body: '' }
    const res = {
      statusCode: 0,
      setHeader(name: string, value: string) { answer.headers[name] = value },
      end(chunk?: string) { answer.status = res.statusCode; answer.body = chunk ?? '' },
    } as unknown as ServerResponse
    await handler(request('POST', JSON.stringify({ direct: true })), res)
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.body)).toEqual({ ok: true })
    expect(linkSaves).toEqual([{ direct: true }])
  })
})

describe('service tier route', () => {
  it('refuses a read that names no conversation', async () => {
    const { answer } = routesOver()
    const req = Object.assign(request('GET'), { url: `${SERVICE_TIER_PATH}?model=gpt-5.2` })
    const { status } = await answer(SERVICE_TIER_PATH, req)
    expect(status).toBe(400)
  })

  it('answers the level stored for a named conversation', async () => {
    const { answer } = routesOver({
      serviceTier: async (session, model) => ({ session, model, tier: 'ultrafast', chosen: true }),
    })
    const req = Object.assign(request('GET'), { url: `${SERVICE_TIER_PATH}?session=s1&model=gpt-5.2` })
    const { status, body } = await answer(SERVICE_TIER_PATH, req)
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual({ session: 's1', model: 'gpt-5.2', tier: 'ultrafast', chosen: true })
  })

  it('stores the level a post names', async () => {
    const { answer, tierSaves } = routesOver()
    const post = { session: 's1', model: 'gpt-5.2', tier: 'fast' }
    const { status, body } = await answer(SERVICE_TIER_PATH, request('POST', JSON.stringify(post)))
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual({ ok: true })
    expect(tierSaves).toEqual([post])
  })

  it('refuses a level the site does not price', async () => {
    const { answer, tierSaves } = routesOver()
    const post = { session: 's1', model: 'gpt-5.2', tier: 'turbo' }
    const { status } = await answer(SERVICE_TIER_PATH, request('POST', JSON.stringify(post)))
    expect(status).toBe(400)
    expect(tierSaves).toEqual([])
  })

  it('reports a refused choice as a conflict', async () => {
    const { answer } = routesOver({
      saveServiceTier: async () => ({ message: 'glm-5.3 不是 GPT 模型，没有服务等级' }),
    })
    const post = { session: 's1', model: 'glm-5.3', tier: 'fast' }
    const { status } = await answer(SERVICE_TIER_PATH, request('POST', JSON.stringify(post)))
    expect(status).toBe(409)
  })
})

describe('group route', () => {
  it('forwards optional remember flag and omits it when absent', async () => {
    const { answer, groupSaves } = routesOver()
    const first = { session: 's1', model: 'gpt-5.2', group: 'vip' }
    const second = { session: 's1', model: 'gpt-5.2', group: 'default', remember: false }
    expect((await answer(GROUP_PATH, request('POST', JSON.stringify(first)))).status).toBe(200)
    expect((await answer(GROUP_PATH, request('POST', JSON.stringify(second)))).status).toBe(200)
    expect(groupSaves).toEqual([first, second])
  })

  it('rejects a non-boolean remember field', async () => {
    const { answer, groupSaves } = routesOver()
    const post = { session: 's1', model: 'gpt-5.2', group: 'vip', remember: 'no' }
    const { status, body } = await answer(GROUP_PATH, request('POST', JSON.stringify(post)))
    expect(status).toBe(400)
    expect(JSON.parse(body).message).toBe('remember 必须是布尔值')
    expect(groupSaves).toEqual([])
  })
})
