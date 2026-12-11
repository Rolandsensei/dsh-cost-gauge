/**
 * Host half of `dsh-cost-gauge`: one `costMeter` session projection that turns
 * provider-reported token usage into DeepSeek credit (CNY) spend.
 *
 * The fold reads only durable session events (`turn/start`,
 * `assistant/message`), so the figures are exact, replayable and identical
 * after resume, fork or a cold checkpoint restore. Pricing is applied per
 * request at the time that request completed, which keeps the peak/off-peak
 * (峰谷) tariff of each historical call correct even across a tariff switch.
 *
 * The Client half renders the numbers; this module owns nothing else.
 */

/** Cordis plugin name. */
export const name = 'cost-gauge'

/** The projection registry is this plugin's whole purpose. */
export const inject = ['sessionProjections']

/** Integer credit units per CNY: 1e-8 CNY keeps float drift out of the ledger. */
const UNITS_PER_CNY = 1e8

/**
 * Built-in DeepSeek tariff, CNY per million tokens, as `[off-peak, peak]`.
 *
 * Off-peak is the default; peak applies on Beijing-time weekday
 * 09:00–12:00 and 14:00–18:00 (weekends and China public holidays stay
 * off-peak). Source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing
 */
const BUILTIN_MODELS = {
  'deepseek-v4-pro': { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
  'deepseek-v4-flash': { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
  'deepseek-flash': { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
  // Route ids carry build suffixes and point releases ("deepseek-v4.1-flash-1017"),
  // so the family keyword is the last resort before the default: matching `pro`
  // must never fall through to the flash tier, which would underprice by 3x.
  'flash': { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
  'pro': { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
  _default: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
}

/** Beijing-time peak windows, in whole hours (from inclusive, to exclusive). */
const BUILTIN_PEAK_HOURS = [[9, 12], [14, 18]]

/**
 * Beijing-time dates that stay off-peak all day even when they fall on a
 * weekday (China statutory holidays, 2026 arrangement). Replace through
 * `config.holidays` in `cordis.patch.yml` when a new year is published.
 */
const BUILTIN_HOLIDAYS = [
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
  '2026-10-06', '2026-10-07',
]

/** Numeric state fields, all non-negative; the persisted-cache validation gate. */
const NUMBER_FIELDS = [
  'turn', 'turnUnits', 'turnRequests',
  'turnMissTokens', 'turnHitTokens', 'turnWriteTokens', 'turnOutTokens',
  'sessionUnits', 'requests',
  'missTokens', 'hitTokens', 'writeTokens', 'outTokens',
  'lastUnits',
]

/**
 * Read one finite non-negative number, else 0.
 * @param value - candidate from an event payload or config.
 * @returns the number, or 0 when it is not usable.
 */
function count(value) {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/**
 * Split a millisecond timestamp into Beijing calendar fields.
 * @param ms - epoch milliseconds.
 * @returns the Beijing date string, weekday, and hour.
 */
function beijingOf(ms) {
  const shifted = new Date(Number(ms) + 8 * 3600 * 1000)
  return {
    date: shifted.toISOString().slice(0, 10),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
  }
}

/**
 * Whether a request completed inside a Beijing-time peak window.
 * @param ms - completion time in epoch milliseconds.
 * @param settings - normalized plugin settings.
 * @returns true for the peak tariff.
 */
function isPeakTime(ms, settings) {
  const { date, weekday, hour } = beijingOf(ms)
  if (settings.weekendValley && (weekday === 0 || weekday === 6)) return false
  if (settings.holidays.has(date)) return false
  for (const [from, to] of settings.peakHours) {
    if (hour >= from && hour < to) return true
  }
  return false
}

/**
 * Resolve one model's tariff by longest substring match.
 * @param model - provider model id from the assistant message.
 * @param models - tariff table keyed by model fragment.
 * @returns the matching tariff, or the default tariff.
 */
function priceFor(model, models) {
  const needle = String(model || '').toLowerCase()
  const keys = Object.keys(models)
    .filter(key => key !== '_default')
    .sort((a, b) => b.length - a.length)
  for (const key of keys) {
    if (needle.includes(key.toLowerCase())) return models[key]
  }
  return models._default
}

/**
 * Merge the row's config over the built-in defaults.
 * @param config - the patch row's `config` object, possibly absent.
 * @returns normalized settings.
 */
function normalizeConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const models = { ...BUILTIN_MODELS }
  if (raw.models !== null && typeof raw.models === 'object') {
    for (const [key, value] of Object.entries(raw.models)) {
      const tariff = {}
      for (const bucket of ['hit', 'miss', 'out']) {
        const pair = value !== null && typeof value === 'object' ? value[bucket] : undefined
        if (Array.isArray(pair) && pair.length === 2) {
          tariff[bucket] = [count(pair[0]), count(pair[1])]
        }
      }
      if (tariff.hit && tariff.miss && tariff.out) models[key] = tariff
    }
  }
  if (!models._default) models._default = BUILTIN_MODELS._default
  const peakHours = Array.isArray(raw.peakHours)
    ? raw.peakHours
      .filter(pair => Array.isArray(pair) && pair.length === 2)
      .map(([from, to]) => [count(from), count(to)])
    : BUILTIN_PEAK_HOURS
  return {
    currency: typeof raw.currency === 'string' && raw.currency.length > 0 ? raw.currency : '¥',
    models,
    peakHours,
    weekendValley: raw.weekendValley !== false,
    holidays: new Set(Array.isArray(raw.holidays) ? raw.holidays.filter(d => typeof d === 'string') : BUILTIN_HOLIDAYS),
    estimateOutputTokens: count(raw.estimateOutputTokens) || 1200,
  }
}

/**
 * Price one completed request in integer credit units.
 * @param usage - the assistant message's provider usage record.
 * @param model - the route's model id.
 * @param at - completion time in epoch milliseconds.
 * @param settings - normalized plugin settings.
 * @returns billed token buckets, their cost in units, and the tariff tier used.
 */
function priceRequest(usage, model, at, settings) {
  // `inputTokens` is the uncached prompt only; a cache write is billed at the
  // miss price but stays its own bucket so the totals never double count.
  const miss = count(usage.inputTokens)
  const write = count(usage.cacheWriteTokens)
  const hit = count(usage.cacheReadTokens)
  const out = count(usage.outputTokens)
  const price = priceFor(model, settings.models)
  const tier = isPeakTime(at, settings) ? 1 : 0
  const units = Math.round(
    ((miss + write) * price.miss[tier] + hit * price.hit[tier] + out * price.out[tier]) * 100,
  )
  return {
    miss, hit, write, out, units,
    model: typeof model === 'string' ? model : '',
  }
}

/** Initial fold state: an empty, fully zeroed ledger. */
function initialState() {
  return {
    turn: 0,
    turnUnits: 0,
    turnRequests: 0,
    turnMissTokens: 0,
    turnHitTokens: 0,
    turnWriteTokens: 0,
    turnOutTokens: 0,
    sessionUnits: 0,
    requests: 0,
    missTokens: 0,
    hitTokens: 0,
    writeTokens: 0,
    outTokens: 0,
    lastUnits: 0,
    inflight: false,
    model: '',
  }
}

/** Persisted-state validation gate: same reference in, same reference out. */
const stateSchema = {
  parse(value) {
    if (typeof value !== 'object' || value === null) {
      throw new TypeError('cost-gauge: projection state is not an object')
    }
    const state = {}
    for (const field of NUMBER_FIELDS) {
      const n = value[field]
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
        throw new TypeError(`cost-gauge: projection state field "${field}" is invalid`)
      }
      state[field] = n
    }
    state.model = typeof value.model === 'string' ? value.model : ''
    // Optional addition: rows written before the in-flight marker fold as idle.
    state.inflight = value.inflight === true
    return state
  },
}

/** Wire-payload validation gate: validates the view and keeps its identity. */
const viewSchema = {
  parse(value) {
    if (typeof value !== 'object' || value === null) {
      throw new TypeError('cost-gauge: projection view is not an object')
    }
    for (const group of ['session', 'turn', 'estimate']) {
      const part = value[group]
      if (typeof part !== 'object' || part === null) {
        throw new TypeError(`cost-gauge: projection view.${group} is invalid`)
      }
    }
    if (typeof value.currency !== 'string') {
      throw new TypeError('cost-gauge: projection view.currency is invalid')
    }
    return value
  },
}

/**
 * Build the `costMeter` projection unit closed over the row's settings.
 * @param settings - normalized plugin settings.
 * @returns the projection definition to register.
 */
function createDefinition(settings) {
  /** Credit units in CNY, rounded past float noise. */
  const cny = units => Math.round(units) / UNITS_PER_CNY

  const view = (state) => {
    const prompt = state.missTokens + state.hitTokens + state.writeTokens
    // The next request's completion length: use what this session already
    // produced once there are enough samples, instead of one assumed constant.
    const observedOutput = state.requests >= 3 && state.outTokens > 0
      ? Math.round(state.outTokens / state.requests)
      : settings.estimateOutputTokens
    return {
      currency: settings.currency,
      model: state.model,
      session: {
        cost: cny(state.sessionUnits),
        tokens: prompt + state.outTokens,
        requests: state.requests,
        missTokens: state.missTokens,
        hitTokens: state.hitTokens,
        writeTokens: state.writeTokens,
        outTokens: state.outTokens,
      },
      turn: {
        number: state.turn,
        cost: cny(state.turnUnits),
        requests: state.turnRequests,
        // A request is on the wire right now; its usage lands with the message.
        inflight: state.inflight === true,
      },
      estimate: {
        lastCost: cny(state.lastUnits),
        // Observed cache-hit share of the prompt, used to price the next prompt.
        hitRatio: prompt > 0 ? state.hitTokens / prompt : 0,
        outputTokens: observedOutput,
        observed: state.requests >= 3 && state.outTokens > 0,
      },
      pricing: {
        models: settings.models,
        peakHours: settings.peakHours,
        weekendValley: settings.weekendValley,
        holidays: [...settings.holidays],
      },
    }
  }

  return {
    key: 'costMeter',
    // Version 2 splits cache writes out of `missTokens` (they were counted
    // twice in the token total), so older checkpoint rows must be refolded.
    stateVersion: 2,
    stateSchema,
    init: initialState,
    apply: (state, event) => {
      switch (event.type) {
        case 'turn/start':
          return {
            ...state,
            turn: count(event.data.turn),
            turnUnits: 0,
            turnRequests: 0,
            turnMissTokens: 0,
            turnHitTokens: 0,
            turnWriteTokens: 0,
            turnOutTokens: 0,
            inflight: true,
          }
        case 'step/start':
          return state.inflight === true ? state : { ...state, inflight: true }
        case 'step/end':
        case 'turn/end':
          return state.inflight === true ? { ...state, inflight: false } : state
        // `request/context` records the route of the NEXT request, so a model
        // switch re-prices the estimate before that request is billed.
        case 'request/context': {
          const route = event.data.model
          if (typeof route !== 'string' || route === '' || route === state.model) return state
          return { ...state, model: route }
        }
        case 'assistant/message': {
          const usage = event.data.usage
          if (typeof usage !== 'object' || usage === null) {
            return state.inflight === true ? { ...state, inflight: false } : state
          }
          const model = event.data.message !== null && typeof event.data.message === 'object'
            && event.data.message.source !== null && typeof event.data.message.source === 'object'
            ? event.data.message.source.model
            : ''
          const priced = priceRequest(usage, model, event.time, settings)
          // A defensive duplicate cannot be told apart from a retry's second
          // attempt, so every usage-carrying message is billed: retries are
          // billed by the provider too.
          const sameTurn = state.turn === count(event.data.turn)
          return {
            ...state,
            turn: sameTurn ? state.turn : count(event.data.turn),
            turnUnits: (sameTurn ? state.turnUnits : 0) + priced.units,
            turnRequests: (sameTurn ? state.turnRequests : 0) + 1,
            turnMissTokens: (sameTurn ? state.turnMissTokens : 0) + priced.miss,
            turnHitTokens: (sameTurn ? state.turnHitTokens : 0) + priced.hit,
            turnWriteTokens: (sameTurn ? state.turnWriteTokens : 0) + priced.write,
            turnOutTokens: (sameTurn ? state.turnOutTokens : 0) + priced.out,
            sessionUnits: state.sessionUnits + priced.units,
            requests: state.requests + 1,
            missTokens: state.missTokens + priced.miss,
            hitTokens: state.hitTokens + priced.hit,
            writeTokens: state.writeTokens + priced.write,
            outTokens: state.outTokens + priced.out,
            lastUnits: priced.units,
            inflight: false,
            model: priced.model,
          }
        }
        default:
          return state
      }
    },
    wire: { viewSchema, view, summary: false },
  }
}

/**
 * Register the `costMeter` unit on the projection registry.
 * @param ctx - registrant context carrying `sessionProjections`.
 * @param config - the patch row's config, merged over the built-in tariff.
 * @returns when the unit is ready.
 */
export async function apply(ctx, config) {
  await ctx.sessionProjections.register(createDefinition(normalizeConfig(config)))
}