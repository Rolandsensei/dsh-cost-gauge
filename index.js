/**
 * Host half of `dsh-cost-gauge`: one `costMeter` session projection that turns
 * provider-reported token usage into DeepSeek credit (CNY) spend.
 *
 * The fold reads only durable session events (`turn/start`, `assistant/message`),
 * so the figures are exact, replayable and identical after resume, fork or a
 * cold checkpoint restore. Pricing is applied per request at the time that
 * request completed, which keeps the peak/off-peak (峰谷) tariff of each
 * historical call correct even across a tariff switch.
 *
 * Besides the three totals the unit keeps a bounded ledger — the last requests,
 * a per-model split and the peak/valley split — so the Client half can show
 * *where* the money went instead of only how much. Every extra field is
 * bounded on purpose: the projection state is persisted as JSON.
 *
 * The Client half renders the numbers; this module owns nothing else.
 */

/** Cordis plugin name. */
export const name = 'cost-gauge'

/** The projection registry is this plugin's whole purpose. */
export const inject = ['sessionProjections']

/** Integer credit units per CNY: 1e-8 CNY keeps float drift out of the ledger. */
const UNITS_PER_CNY = 1e8

/** Requests kept in the ledger shown by the detail panel. */
const HISTORY_LIMIT = 20

/** Distinct models kept per session before the tail folds into `*`. */
const MODEL_LIMIT = 8

/** Recent completion lengths averaged into the next-request estimate. */
const OUTPUT_WINDOW = 5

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
  'lastUnits', 'peakUnits', 'valleyUnits',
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
export function isPeakTime(ms, settings) {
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
  return resolvePrice(model, models).tariff
}

/** Family keywords that stand in for a whole price tier. */
const FAMILY_KEYS = new Set(['flash', 'pro'])

/**
 * Resolve a route id to its tariff *and* how sure that resolution is, so the
 * UI can say "this is a guess" instead of quietly showing a made-up number.
 * @param model - provider model id.
 * @param models - tariff table keyed by model fragment.
 * @returns the tariff plus `exact` (id is a key), `known` (matched a longer
 *   key), `family` (matched a `flash`/`pro` tier keyword) or `default`/`unknown`.
 */
export function resolvePrice(model, models) {
  const needle = String(model || '').toLowerCase()
  if (needle === '') return { tariff: models._default, match: 'unknown' }
  if (Object.hasOwn(models, needle)) return { tariff: models[needle], match: 'exact' }
  const keys = Object.keys(models)
    .filter(key => key !== '_default')
    .sort((a, b) => b.length - a.length)
  for (const key of keys) {
    if (!needle.includes(key.toLowerCase())) continue
    return { tariff: models[key], match: FAMILY_KEYS.has(key.toLowerCase()) ? 'family' : 'known' }
  }
  return { tariff: models._default, match: 'default' }
}

/**
 * Merge the row's config over the built-in defaults.
 * @param config - the patch row's `config` object, possibly absent.
 * @returns normalized settings.
 */
export function normalizeConfig(config) {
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
  const budget = raw.budget !== null && typeof raw.budget === 'object' ? raw.budget : {}
  return {
    currency: typeof raw.currency === 'string' && raw.currency.length > 0 ? raw.currency : '¥',
    models,
    peakHours,
    weekendValley: raw.weekendValley !== false,
    holidays: new Set(Array.isArray(raw.holidays) ? raw.holidays.filter(d => typeof d === 'string') : BUILTIN_HOLIDAYS),
    estimateOutputTokens: count(raw.estimateOutputTokens) || 1200,
    // 0 disables the corresponding warning; the figures are then never recolored.
    budget: { turn: count(budget.turn), session: count(budget.session) },
    display: {
      mode: raw.mode === 'compact' ? 'compact' : 'full',
      hideEstimate: raw.hideEstimate === true,
      // Hides the whole line until the session has actually spent this much.
      minSessionCost: count(raw.minSessionCost),
      // Narrow windows switch to the compact line on their own.
      autoCompact: raw.autoCompact !== false,
    },
    // The provider the built-in tariff describes. A session routed elsewhere
    // is still counted, but the panel says the tariff may not apply.
    provider: typeof raw.provider === 'string' && raw.provider.length > 0 ? raw.provider : 'deepseek',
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
export function priceRequest(usage, model, at, settings) {
  // `inputTokens` is the uncached prompt only; a cache write is billed at the
  // miss price but stays its own bucket so the totals never double count.
  const miss = count(usage.inputTokens)
  const write = count(usage.cacheWriteTokens)
  const hit = count(usage.cacheReadTokens)
  const out = count(usage.outputTokens)
  const price = priceFor(model, settings.models)
  const peak = isPeakTime(at, settings)
  const tier = peak ? 1 : 0
  const units = Math.round(
    ((miss + write) * price.miss[tier] + hit * price.hit[tier] + out * price.out[tier]) * 100,
  )
  return {
    miss, hit, write, out, units, peak,
    model: typeof model === 'string' ? model : '',
    match: resolvePrice(model, settings.models).match,
  }
}

/** Initial fold state: an empty, fully zeroed ledger. */
export function initialState() {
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
    peakUnits: 0,
    valleyUnits: 0,
    inflight: false,
    model: '',
    provider: '',
    // Bounded ledger. `recent` is the last OUTPUT_WINDOW completion lengths,
    // `models` the per-route split, `history` the last HISTORY_LIMIT requests.
    recent: [],
    models: {},
    history: [],
  }
}

/** Declared projection key, reused by the definition and its tests. */
export const KEY = 'costMeter'

/** Persisted-state validation gate. */
const stateSchema = {
  parse(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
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
    // Optional additions: rows written by an older version fold as idle and empty.
    state.inflight = value.inflight === true
    state.provider = typeof value.provider === 'string' ? value.provider : ''
    state.recent = Array.isArray(value.recent)
      ? value.recent.filter(n => typeof n === 'number' && Number.isFinite(n) && n >= 0).slice(-OUTPUT_WINDOW)
      : []
    state.models = {}
    if (value.models !== null && typeof value.models === 'object' && !Array.isArray(value.models)) {
      for (const [key, row] of Object.entries(value.models)) {
        if (row === null || typeof row !== 'object') continue
        if (typeof row.u !== 'number' || !Number.isFinite(row.u) || row.u < 0) continue
        if (typeof row.n !== 'number' || !Number.isFinite(row.n) || row.n < 0) continue
        state.models[key] = { u: row.u, n: row.n }
      }
    }
    state.history = []
    if (Array.isArray(value.history)) {
      for (const row of value.history.slice(-HISTORY_LIMIT)) {
        if (row === null || typeof row !== 'object') continue
        const entry = { t: 0, u: 0, i: 0, h: 0, o: 0, r: 0, p: false, m: '' }
        let valid = true
        for (const field of ['t', 'u', 'i', 'h', 'o', 'r']) {
          const n = row[field]
          if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) { valid = false; break }
          entry[field] = n
        }
        if (!valid) continue
        entry.p = row.p === true
        entry.m = typeof row.m === 'string' ? row.m : ''
        state.history.push(entry)
      }
    }
    return state
  },
}

/** Wire-payload validation gate: validates the view and keeps its identity. */
const viewSchema = {
  parse(value) {
    if (typeof value !== 'object' || value === null) {
      throw new TypeError('cost-gauge: projection view is not an object')
    }
    for (const group of ['session', 'turn', 'estimate', 'breakdown', 'pricing', 'display', 'budget']) {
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
 * Add one priced request to the bounded per-model split.
 * @param models - current split, keyed by route id (`*` for the folded tail).
 * @param model - route id of the request.
 * @param units - its cost in credit units.
 * @returns the next split (the same reference when nothing changed).
 */
function addModel(models, model, units) {
  const key = model === '' ? '*' : model
  const prev = models[key] ?? { u: 0, n: 0 }
  const next = { ...models, [key]: { u: prev.u + units, n: prev.n + 1 } }
  // Fold the cheapest routes into `*` until the split fits, so a session that
  // hops models still has a bounded, persisted state.
  while (Object.keys(next).length > MODEL_LIMIT) {
    const victim = Object.keys(next)
      .filter(k => k !== '*')
      .sort((a, b) => next[a].u - next[b].u)[0]
    if (victim === undefined) break
    const drop = next[victim]
    const tail = next['*'] ?? { u: 0, n: 0 }
    delete next[victim]
    next['*'] = { u: tail.u + drop.u, n: tail.n + drop.n }
  }
  return next
}

/**
 * Build the `costMeter` projection unit closed over the row's settings.
 * @param settings - normalized plugin settings.
 * @returns the projection definition to register.
 */
export function createDefinition(settings) {
  /** Credit units in CNY, rounded past float noise. */
  const cny = units => Math.round(units) / UNITS_PER_CNY

  const view = (state) => {
    const prompt = state.missTokens + state.hitTokens + state.writeTokens
    // The next request's completion length: average what this session recently
    // produced instead of one assumed constant, so the estimate tracks the work.
    const samples = state.recent.length
    const observedOutput = samples >= 3
      ? Math.round(state.recent.reduce((sum, n) => sum + n, 0) / samples)
      : settings.estimateOutputTokens
    const models = Object.entries(state.models)
      .map(([model, row]) => ({ model, cost: cny(row.u), units: row.u, requests: row.n }))
      .sort((a, b) => b.units - a.units)
      .map(({ model, cost, requests }) => ({ model, cost, requests }))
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
        peakCost: cny(state.peakUnits),
        valleyCost: cny(state.valleyUnits),
      },
      turn: {
        number: state.turn,
        cost: cny(state.turnUnits),
        requests: state.turnRequests,
        tokens: state.turnMissTokens + state.turnHitTokens + state.turnWriteTokens + state.turnOutTokens,
        // A request is on the wire right now; its usage lands with the message.
        inflight: state.inflight === true,
      },
      estimate: {
        lastCost: cny(state.lastUnits),
        // Observed cache-hit share of the prompt, used to price the next prompt.
        hitRatio: prompt > 0 ? state.hitTokens / prompt : 0,
        outputTokens: observedOutput,
        samples,
        observed: samples >= 3,
      },
      breakdown: {
        models,
        recent: state.history.slice(-6).reverse().map(row => ({
          at: row.t,
          model: row.m,
          cost: cny(row.u),
          input: row.i,
          hit: row.h,
          output: row.o,
          turn: row.r,
          peak: row.p === true,
        })),
      },
      budget: { ...settings.budget },
      display: { ...settings.display },
      pricing: {
        models: settings.models,
        peakHours: settings.peakHours,
        weekendValley: settings.weekendValley,
        holidays: [...settings.holidays],
        // How sure the current route's tariff is, and whether the route even
        // belongs to the provider this tariff table describes.
        match: resolvePrice(state.model, settings.models).match,
        provider: state.provider,
        expectedProvider: settings.provider,
        foreign: state.provider !== ''
          && !state.provider.toLowerCase().includes(settings.provider.toLowerCase()),
      },
    }
  }

  return {
    key: KEY,
    // Version 3 adds the bounded ledger (recent / models / history) and the
    // peak-valley split, so older checkpoint rows must be refolded.
    stateVersion: 3,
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
          const provider = event.data.provider
          const nextModel = typeof route === 'string' && route !== '' ? route : state.model
          const nextProvider = typeof provider === 'string' && provider !== '' ? provider : state.provider
          if (nextModel === state.model && nextProvider === state.provider) return state
          return { ...state, model: nextModel, provider: nextProvider }
        }
        case 'assistant/message': {
          const message = event.data.message !== null && typeof event.data.message === 'object'
            ? event.data.message
            : null
          const usage = event.data.usage !== null && typeof event.data.usage === 'object'
            ? event.data.usage
            // Older logs carried the record on the message itself.
            : message !== null && message.usage !== null && typeof message.usage === 'object'
              ? message.usage
              : null
          if (usage === null) {
            return state.inflight === true ? { ...state, inflight: false } : state
          }
          const model = message !== null && message.source !== null && typeof message.source === 'object'
            ? message.source.model
            : ''
          const provider = message !== null && message.source !== null && typeof message.source === 'object'
            && typeof message.source.provider === 'string'
            ? message.source.provider
            : ''
          const priced = priceRequest(usage, model, event.time, settings)
          // A defensive duplicate cannot be told apart from a retry's second
          // attempt, so every usage-carrying message is billed: retries are
          // billed by the provider too.
          const sameTurn = state.turn === count(event.data.turn)
          const turn = sameTurn ? state.turn : count(event.data.turn)
          const history = state.history.length >= HISTORY_LIMIT
            ? state.history.slice(1 - HISTORY_LIMIT)
            : state.history.slice()
          history.push({
            t: count(event.time),
            m: priced.model,
            u: priced.units,
            i: priced.miss + priced.write,
            h: priced.hit,
            o: priced.out,
            r: turn,
            p: priced.peak,
          })
          return {
            ...state,
            turn,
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
            peakUnits: state.peakUnits + (priced.peak ? priced.units : 0),
            valleyUnits: state.valleyUnits + (priced.peak ? 0 : priced.units),
            recent: [...state.recent, priced.out].slice(-OUTPUT_WINDOW),
            models: addModel(state.models, priced.model, priced.units),
            history,
            inflight: false,
            model: priced.model,
            provider: provider === '' ? state.provider : provider,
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
