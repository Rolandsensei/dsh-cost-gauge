import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * Guards two failure modes that a plugin shipped to a market cannot afford:
 * a visible string with no dictionary entry (the UI shows a raw key), and a
 * theme token used without a fallback (the text silently disappears when the
 * token is missing or renamed).
 *
 * The client half is loaded exactly the way the browser loader loads it, with
 * a React stand-in, so these checks run over the real component code.
 */

const reactState = { hooks: 0 }
const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
  useState(initial) {
    reactState.hooks += 1
    // Second hook is the panel's open flag; keep the panel open so its strings
    // are exercised too.
    const value = reactState.hooks === 2 ? true : (typeof initial === 'function' ? initial() : initial)
    return [value, () => {}]
  },
  useEffect() {},
  useRef() { return { current: null } },
  useCallback(fn) { return fn },
}

let captured = null
let dictionaries = null
globalThis.window = { __ModuleLoader__: { load(definition) { captured = definition } } }
globalThis.document = {
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  head: { appendChild() {} },
  addEventListener() {},
  removeEventListener() {},
}
await import('../client.js')

const client = captured.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error('unexpected module ' + name)
})

let component = null
client.apply({
  effect(fn) { fn() },
  locale: { register(namespace, dicts) { dictionaries = dicts } },
  slots: {
    inject(name, fn) { fn() },
    register(slot, render) { component = render; return slot },
  },
})
assert.equal(typeof component, 'function', 'the dock component registers')

/** Render one pass with a fresh hook counter. */
function render(props) {
  reactState.hooks = 0
  return component(props)
}

/**
 * Build a translate seat that records every key the component asks for.
 * @param dict - one locale dictionary.
 * @param missing - collector for keys absent from the dictionary.
 * @returns a `t` function.
 */
function translate(dict, missing) {
  return (key, params) => {
    if (!(key in dict)) {
      missing.push(key)
      return key
    }
    let text = dict[key]
    if (params !== null && typeof params === 'object') {
      for (const [name, value] of Object.entries(params)) {
        text = text.split('{' + name + '}').join(String(value))
      }
    }
    return text
  }
}

/** A projection view shaped like one real mid-session read. */
function view() {
  return {
    currency: '¥',
    model: 'deepseek-v4.1-flash-1017',
    session: {
      cost: 0.2134, tokens: 12345, requests: 4,
      missTokens: 9000, hitTokens: 3000, writeTokens: 200, outTokens: 500,
      peakCost: 0.05, valleyCost: 0.1634,
    },
    turn: { number: 2, cost: 0.0132, requests: 1, tokens: 1200, inflight: true },
    estimate: { lastCost: 0.0132, hitRatio: 0.25, outputTokens: 400, samples: 4, observed: true },
    breakdown: {
      models: [{ model: 'deepseek-v4.1-flash-1017', cost: 0.2, requests: 3 }],
      recent: [{
        at: Date.UTC(2026, 11, 15, 2, 0, 0), model: 'deepseek-v4.1-flash-1017', cost: 0.0132,
        input: 1000, hit: 200, output: 300, turn: 2, peak: false,
      }],
    },
    budget: { turn: 0, session: 0 },
    display: { mode: 'full', hideEstimate: false, minSessionCost: 0, autoCompact: true },
    pricing: {
      models: { _default: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] } },
      peakHours: [[9, 12], [14, 18]],
      weekendValley: true,
      holidays: [],
      match: 'known',
      provider: 'deepseek',
      expectedProvider: 'deepseek',
      foreign: false,
    },
  }
}

/** Every state the line and the panel can be in. */
function scenarios() {
  const list = []
  const push = (name, mutate, pressure, clock) => {
    const data = view()
    mutate?.(data)
    list.push({ name, data, pressure, clock })
  }

  push('full row with a panel', null, { projectedTokens: 12000 })
  push('no context pressure yet', null, undefined)
  push('compact line', (v) => { v.display.mode = 'compact' }, { projectedTokens: 12000 })
  push('zero spend', (v) => {
    v.session.cost = 0
    v.turn.cost = 0
    v.estimate.lastCost = 0
    v.session.requests = 0
    v.turn.number = 1
  }, { projectedTokens: 12000 })
  push('unknown model priced at the default tier', (v) => { v.pricing.match = 'default' }, { projectedTokens: 12000 })
  push('route from another provider', (v) => {
    v.pricing.foreign = true
    v.pricing.provider = 'openrouter'
  }, { projectedTokens: 12000 })
  push('no route known yet', (v) => { v.model = '' }, { projectedTokens: 12000 })
  push('budget exceeded', (v) => {
    v.budget = { turn: 0.01, session: 0.1 }
  }, { projectedTokens: 12000 })
  push('empty ledger', (v) => {
    v.breakdown = { models: [], recent: [] }
  }, { projectedTokens: 12000 })
  push('cache hit rate still zero', (v) => {
    v.session.hitTokens = 0
    v.estimate.hitRatio = 0
  }, { projectedTokens: 12000 })
  // Both branches of the switch countdown: minutes-only and hours-plus-minutes,
  // and the peak side as well as the off-peak side.
  push('one minute-scale countdown inside peak', null, { projectedTokens: 12000 }, Date.UTC(2026, 11, 15, 3, 0, 0))
  push('hours-scale countdown inside peak', null, { projectedTokens: 12000 }, Date.UTC(2026, 11, 15, 2, 0, 0))
  push('countdown into peak', null, { projectedTokens: 12000 }, Date.UTC(2026, 11, 15, 0, 30, 0))
  return list
}

test('both dictionaries declare the same keys', () => {
  assert.ok(dictionaries !== null, 'the client registers its dictionaries')
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort())
})

test('every string the component asks for exists in both locales', () => {
  const realNow = Date.now
  try {
    for (const locale of ['zh', 'en']) {
      const dict = dictionaries[locale]
      const seen = new Set()
      for (const scenario of scenarios()) {
        Date.now = () => scenario.clock ?? Date.UTC(2026, 11, 15, 14, 0, 0)
        const missing = []
        render({
          useProjection: key => (key === 'costMeter' ? scenario.data : scenario.pressure),
          t: (key, params) => {
            seen.add(key)
            return translate(dict, missing)(key, params)
          },
        })
        assert.deepEqual(
          missing, [],
          `${locale}: missing dictionary keys in scenario "${scenario.name}"`,
        )
      }
      // A vacuous pass would mean the component never asked for a string; the
      // scenario matrix asks for this many distinct ones.
      assert.ok(seen.size >= 18, `${locale}: only ${seen.size} keys were requested`)
    }
  } finally {
    Date.now = realNow
  }
})

test('every theme token has a fallback unless it is a core label token', () => {
  const css = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // These three ship with every theme, so the fallback would be dead weight.
  const core = new Set([
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
  ])
  const usages = [...css.matchAll(/var\((--dsw-[a-z0-9-]+)(\s*,[^)]*)?\)/g)]
  assert.ok(usages.length > 0, 'the stylesheet references theme tokens')
  const bare = usages.filter(m => m[2] === undefined && !core.has(m[1])).map(m => m[1])
  assert.deepEqual([...new Set(bare)], [], 'these tokens need a fallback color')

  // Any token that is not a core label must at least look like a theme token.
  for (const [, token] of usages) {
    assert.match(token, /^--dsw-(alias|specific|elevation|radius|menu)-[a-z0-9-]+$/, `unexpected token ${token}`)
  }
})
