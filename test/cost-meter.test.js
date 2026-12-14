import test from 'node:test'
import assert from 'node:assert/strict'

import {
  KEY, apply, createDefinition, initialState, isPeakTime, normalizeConfig, priceRequest,
} from '../index.js'

/** Beijing 2026-12-15 10:00 (Tuesday, peak) in epoch ms. */
const PEAK = Date.UTC(2026, 11, 15, 2, 0, 0)

/** Beijing 2026-12-15 20:00 (Tuesday, off-peak) in epoch ms. */
const VALLEY = Date.UTC(2026, 11, 15, 12, 0, 0)

/** Beijing 2026-10-01 10:00 (National Day, off-peak all day). */
const HOLIDAY = Date.UTC(2026, 9, 1, 2, 0, 0)

/**
 * Build the unit under test with optional config overrides.
 * @param config - patch-row config.
 * @returns the registered definition plus its empty state.
 */
function unit(config) {
  const definition = createDefinition(normalizeConfig(config))
  return { definition, state: definition.init({}, 0) }
}

/**
 * One `assistant/message` event carrying provider usage.
 * @param usage - token buckets.
 * @param at - completion time.
 * @param extra - model / turn overrides.
 * @returns a SessionEvent-shaped object.
 */
function message(usage, at, extra = {}) {
  return {
    type: 'assistant/message',
    time: at,
    data: {
      turn: extra.turn ?? 1,
      usage,
      message: { source: { model: extra.model ?? 'deepseek-v4.1-flash-1017' } },
    },
  }
}

test('prices an off-peak flash request in exact CNY', () => {
  const { definition, state } = unit()
  const next = definition.apply(state, message({ inputTokens: 1_000_000 }, VALLEY))
  const view = definition.wire.view(next)
  assert.equal(view.session.cost, 1)
  assert.equal(view.session.requests, 1)
  assert.equal(view.session.missTokens, 1_000_000)
  assert.equal(view.turn.cost, 1)
  assert.equal(view.session.valleyCost, 1)
  assert.equal(view.session.peakCost, 0)
})

test('doubles the price inside a Beijing weekday peak window', () => {
  const { definition, state } = unit()
  const view = definition.wire.view(definition.apply(state, message({ inputTokens: 1_000_000 }, PEAK)))
  assert.equal(view.session.cost, 2)
  assert.equal(view.session.peakCost, 2)
  // The same request after 18:00 must not be repriced by the newer tariff.
  const later = definition.apply(
    definition.apply(initialState(), message({ inputTokens: 1_000_000 }, PEAK, { turn: 1 })),
    message({ inputTokens: 1_000_000 }, VALLEY, { turn: 2 }),
  )
  const both = definition.wire.view(later)
  assert.equal(both.session.cost, 3)
  assert.equal(both.turn.cost, 1)
})

test('keeps statutory holidays off-peak', () => {
  const settings = normalizeConfig()
  assert.equal(isPeakTime(PEAK, settings), true)
  assert.equal(isPeakTime(HOLIDAY, settings), false)
  const weekend = Date.UTC(2026, 11, 19, 2, 0, 0) // Saturday 10:00 Beijing
  assert.equal(isPeakTime(weekend, settings), false)
})

test('resolves versioned route ids by family keyword', () => {
  const { definition, state } = unit()
  const pro = definition.apply(state, message({ inputTokens: 1_000_000 }, VALLEY, { model: 'deepseek-v4.1-pro-20261201' }))
  const cross = definition.apply(initialState(), message({ inputTokens: 1_000_000 }, VALLEY, { model: 'kimi-k3' }))
  assert.equal(definition.wire.view(pro).session.cost, 4.5)
  assert.equal(definition.wire.view(cross).session.cost, 1)
})

test('reports how sure the current route tariff is', () => {
  const { definition } = unit()
  const of = (model) => {
    const state = definition.apply(initialState(), message({ outputTokens: 10 }, VALLEY, { model }))
    return definition.wire.view(state).pricing.match
  }
  assert.equal(of('deepseek-v4-pro'), 'exact')
  assert.equal(of('deepseek-v4.1-flash-1017'), 'family')
  assert.equal(of('some-vendor/deepseek-v4-pro-0711'), 'known')
  assert.equal(of('totally-unknown-model'), 'default')
  assert.equal(of(''), 'unknown')
})

test('flags a route that belongs to another provider', () => {
  const { definition } = unit()
  const route = (provider, model) => definition.apply(initialState(), {
    type: 'request/context', time: VALLEY, data: { provider, model },
  })
  const local = definition.wire.view(route('deepseek', 'deepseek-v4-pro'))
  assert.equal(local.pricing.provider, 'deepseek')
  assert.equal(local.pricing.foreign, false)

  const other = definition.wire.view(route('openrouter', 'deepseek-v4-pro'))
  assert.equal(other.pricing.provider, 'openrouter')
  assert.equal(other.pricing.foreign, true)
  assert.equal(other.pricing.expectedProvider, 'deepseek')
})

test('bills a cache write at the miss price without double counting tokens', () => {
  const { definition, state } = unit()
  const next = definition.apply(state, message({
    inputTokens: 0, cacheWriteTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0,
  }, VALLEY))
  const view = definition.wire.view(next)
  assert.equal(view.session.cost, 1)
  assert.equal(view.session.writeTokens, 1_000_000)
  assert.equal(view.session.tokens, 1_000_000)
})

test('tracks an in-flight request until its usage lands', () => {
  const { definition, state } = unit()
  const opened = definition.apply(state, { type: 'turn/start', time: VALLEY, data: { turn: 1 } })
  assert.equal(definition.wire.view(opened).turn.inflight, true)
  const done = definition.apply(opened, message({ outputTokens: 1000 }, VALLEY))
  assert.equal(definition.wire.view(done).turn.inflight, false)
})

test('keeps the ledger bounded', () => {
  const { definition } = unit()
  let state = initialState()
  for (let i = 0; i < 25; i += 1) {
    state = definition.apply(state, message({ outputTokens: 100 * (i + 1) }, VALLEY, { model: 'model-' + i }))
  }
  assert.equal(state.history.length, 20)
  assert.equal(state.recent.length, 5)
  assert.ok(Object.keys(state.models).length <= 8)
  assert.ok('*' in state.models)
  const view = definition.wire.view(state)
  assert.equal(view.session.requests, 25)
  assert.ok(view.breakdown.models.length <= 8)
  assert.equal(view.breakdown.recent.length, 6)
  // Newest first.
  assert.ok(view.breakdown.recent[0].at >= view.breakdown.recent[1].at)
})

test('estimates the next completion from the recent window', () => {
  const { definition } = unit()
  let state = initialState()
  for (const out of [1000, 2000, 3000]) {
    state = definition.apply(state, message({ outputTokens: out }, VALLEY))
  }
  const view = definition.wire.view(state)
  assert.equal(view.estimate.samples, 3)
  assert.equal(view.estimate.observed, true)
  assert.equal(view.estimate.outputTokens, 2000)
})

test('exposes config for display, budget and pricing', () => {
  const view = createDefinition(normalizeConfig({
    currency: '$',
    mode: 'compact',
    minSessionCost: 0.5,
    budget: { turn: 0.5, session: 5 },
    estimateOutputTokens: 800,
    holidays: ['2026-12-15'],
  })).wire.view(initialState())
  assert.equal(view.currency, '$')
  assert.deepEqual(view.display, { mode: 'compact', hideEstimate: false, minSessionCost: 0.5, autoCompact: true })
  assert.deepEqual(view.budget, { turn: 0.5, session: 5 })
  assert.equal(view.estimate.outputTokens, 800)
  assert.deepEqual(view.pricing.holidays, ['2026-12-15'])
  assert.equal(view.pricing.expectedProvider, 'deepseek')
})

test('validates persisted state and rejects garbage', () => {
  const { definition } = unit()
  const state = definition.apply(initialState(), message({ outputTokens: 10 }, VALLEY))
  const restored = definition.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(restored, state)
  assert.throws(() => definition.stateSchema.parse({}), TypeError)
  assert.throws(() => definition.stateSchema.parse(null), TypeError)
  assert.throws(() => definition.stateSchema.parse({ ...state, sessionUnits: -1 }), TypeError)
  assert.equal(definition.stateVersion, 3)
  assert.equal(definition.key, KEY)
})

test('prices a request synchronously from raw usage', () => {
  const settings = normalizeConfig()
  const priced = priceRequest({ inputTokens: 10, cacheReadTokens: 10, outputTokens: 10 }, 'deepseek-v4-flash-1017', VALLEY, settings)
  assert.equal(priced.peak, false)
  assert.equal(priced.units, Math.round((10 * 1 + 10 * 0.02 + 10 * 4) * 100))
})

test('registers the unit with the projection registry', async () => {
  const registered = []
  await apply({ sessionProjections: { register: definition => { registered.push(definition) } } }, undefined)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].key, 'costMeter')
  assert.equal(registered[0].stateVersion, 3)
  assert.equal(registered[0].wire.summary, false)
  assert.equal(typeof registered[0].wire.viewSchema.parse, 'function')
})

test('falls back to the configured output length before three samples', () => {
  const { definition } = unit({ estimateOutputTokens: 500 })
  const one = definition.apply(initialState(), message({ outputTokens: 2000 }, VALLEY))
  const view = definition.wire.view(one)
  assert.equal(view.estimate.samples, 1)
  assert.equal(view.estimate.observed, false)
  assert.equal(view.estimate.outputTokens, 500)
})
