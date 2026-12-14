import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * Minimal React stand-in: the client half only needs element construction and
 * the five hooks it calls, so the render can run under `node --test`.
 */
const reactCalls = { useState: 0 }
const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
  useState(initial) {
    reactCalls.useState += 1
    // The second `useState` in the component is the panel's open flag.
    const value = reactCalls.useState === 2 ? true : (typeof initial === 'function' ? initial() : initial)
    return [value, () => {}]
  },
  useEffect() {},
  useRef() { return { current: null } },
  useCallback(fn) { return fn },
}

/**
 * Render one pass with a fresh hook counter, so the stand-in can keep the
 * panel open the way a user would and every test sees the same shape.
 * @param component - the dock component.
 * @param props - slot props with a `useProjection` stub.
 * @returns the element tree.
 */
function render(component, props) {
  reactCalls.useState = 0
  return component(props)
}

/** Collect every text child of a rendered tree, expanding function components. */
function texts(node) {
  if (node === null || node === undefined || node === false || node === true) return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(texts)
  if (typeof node.type === 'function') return texts(node.type(node.props))
  return texts(node.children)
}

// The loader stub must exist before the module is evaluated, and a module is
// only evaluated once per process — so load it here and reuse the factory.
let captured = null
globalThis.window = { __ModuleLoader__: { load(definition) { captured = definition } } }
globalThis.document = {
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  head: { appendChild() {} },
  addEventListener() {},
  removeEventListener() {},
}
await import('../client.js')

/** Instantiate the client module with the stub dependency table. */
function loadClient() {
  assert.ok(captured, 'client module registers itself with the loader')
  const require = (name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected module ' + name)
  }
  return captured.factory(require)
}

/** Register the plugin against a stub context and return the dock component. */
function mount(client) {
  let component = null
  client.apply({
    effect(fn) { fn() },
    locale: { register() {} },
    slots: {
      inject(name, fn) { fn() },
      register(slot, render) { component = render; return slot },
    },
  })
  assert.equal(typeof component, 'function')
  return component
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
        at: Date.now(), model: 'deepseek-v4.1-flash-1017', cost: 0.0132,
        input: 1000, hit: 200, output: 300, turn: 2, peak: false,
      }],
    },
    budget: { turn: 0, session: 0 },
    display: { mode: 'full', hideEstimate: false, minSessionCost: 0 },
    pricing: {
      models: { _default: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] } },
      peakHours: [[9, 12], [14, 18]],
      weekendValley: true,
      holidays: [],
    },
  }
}

test('renders the line and the detail panel without a real browser', () => {
  const client = loadClient()
  assert.deepEqual(client.inject, ['slots', 'locale'])
  const component = mount(client)

  const data = { costMeter: view(), contextPressure: { projectedTokens: 12000 } }
  const flat = texts(render(component, { useProjection: key => data[key] })).join(' ')

  // The single line: estimate first, then the in-flight turn and the session.
  assert.match(flat, /下次/)
  assert.match(flat, /≈¥0\.0\d+/)
  assert.match(flat, /本轮/)
  assert.match(flat, /¥0\.0132\+/)
  assert.match(flat, /会话/)
  assert.match(flat, /¥0\.2134/)

  // The panel: totals, buckets, per-model split, ledger and the tariff footer.
  assert.match(flat, /未命中输入/)
  assert.match(flat, /缓存命中率/)
  assert.match(flat, /按模型/)
  assert.match(flat, /最近请求/)
  assert.match(flat, /当前时段/)
})

test('stays hidden before the first completed request and below a cost threshold', () => {
  const component = mount(loadClient())

  const empty = view()
  empty.session.requests = 0
  empty.turn.number = 0
  assert.equal(render(component, { useProjection: key => (key === 'costMeter' ? empty : undefined) }), null)

  const gated = view()
  gated.display = { mode: 'full', hideEstimate: false, minSessionCost: 1 }
  assert.equal(render(component, { useProjection: key => (key === 'costMeter' ? gated : undefined) }), null)
})

/** Text of the dock line only: the panel is the last child of the root span. */
function lineText(node) {
  return texts(node.children.slice(0, -1)).join(' ')
}

test('compact mode keeps the line to the turn and the session', () => {
  const component = mount(loadClient())
  const compact = view()
  compact.display = { mode: 'compact', hideEstimate: false, minSessionCost: 0, autoCompact: true }
  const data = { costMeter: compact, contextPressure: { projectedTokens: 12000 } }
  const line = lineText(render(component, { useProjection: key => data[key] }))

  assert.doesNotMatch(line, /下次|≈/)
  assert.match(line, /本轮/)
  assert.match(line, /会话/)
})

test('warns when the tariff is a guess or belongs to another provider', () => {
  const component = mount(loadClient())

  const guessed = view()
  guessed.pricing = { ...guessed.pricing, match: 'default' }
  const guessedTexts = texts(render(component, { useProjection: key => (key === 'costMeter' ? guessed : undefined) })).join(' ')
  assert.match(guessedTexts, /不在价目表里/)

  const foreign = view()
  foreign.pricing = {
    ...foreign.pricing, match: 'known', provider: 'openrouter', expectedProvider: 'deepseek', foreign: true,
  }
  const foreignTexts = texts(render(component, { useProjection: key => (key === 'costMeter' ? foreign : undefined) })).join(' ')
  assert.match(foreignTexts, /不是 deepseek/)
})
