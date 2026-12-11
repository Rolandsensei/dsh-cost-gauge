/**
 * Client half of `dsh-cost-gauge`: the live spend line under the composer.
 *
 * Every figure comes from a Host-computed projection, so the browser never
 * folds session events itself. `costMeter` carries exact, already-priced spend
 * from provider-reported usage; `contextPressure` carries what the next
 * request's prompt will cost. Their product is the estimate, and it is
 * rendered as an estimate (`≈`) while the exact figures keep four decimals.
 */

window.__ModuleLoader__.load({
  id: 'dsh-cost-gauge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-cost-gauge'

    const zh = {
      aria: '额度花费',
      estimate: '下次',
      turn: '本轮',
      session: '会话',
      unknown: '—',
      tipEstimate: '下一次请求预计 {value}',
      tipSession: '本会话已花 {value}',
      tipTurn: '本轮已花 {value}',
      tipLast: '上次请求 {value}',
      tipRequests: '已完成 {count} 次模型请求',
      tipTokens: '会话 token · 输入 {miss} · 缓存 {hit} · 输出 {out}',
      tipBasis: '估算按实测缓存命中 {percent}%',
      tipBasisNone: '估算按全未命中计（上限）',
      tipInflight: '本次请求进行中，完成后计入',
      peak: '高峰时段',
      valley: '闲时时段',
      tipPending: '完成一次模型请求后开始估算',
    }

    const en = {
      aria: 'Credit spend',
      estimate: 'Next',
      turn: 'Turn',
      session: 'Session',
      unknown: '—',
      tipEstimate: 'Next request: about {value}',
      tipSession: 'This session: {value}',
      tipTurn: 'This turn: {value}',
      tipLast: 'Last request: {value}',
      tipRequests: '{count} model requests completed',
      tipTokens: 'session tokens · in {miss} · cache {hit} · out {out}',
      tipBasis: 'Estimated with a {percent}% cache hit rate',
      tipBasisNone: 'Estimated as all cache misses (upper bound)',
      tipInflight: 'A request is in flight; billed when it lands',
      peak: 'Peak hours',
      valley: 'Off-peak',
      tipPending: 'Estimated after the first completed request',
    }

    const CSS = `
.Dcm-root{display:inline-flex;align-items:center;gap:6px;flex:none;color:var(--dsw-alias-label-tertiary);
 font-family:inherit;font-size:var(--dsh-content-font-size-secondary,13px);
 line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));
 font-variant-numeric:tabular-nums;white-space:nowrap;cursor:help}
.Dcm-item{display:inline-flex;align-items:center}
.Dcm-key{margin-right:4px}
.Dcm-value{color:var(--dsw-alias-label-primary);font-weight:500}
.Dcm-sep{color:var(--dsw-alias-label-dimmed,var(--dsw-alias-label-tertiary))}
@media (hover:hover){.Dcm-root:hover{color:var(--dsw-alias-label-secondary)}}
`

    /**
     * Group the integer part with thousands separators.
     * @param text - plain decimal digits.
     * @returns the grouped text.
     */
    function group(text) {
      return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    /**
     * Format exact spend. The width stays stable from zero upwards, so the
     * centered dock does not reflow when the first request lands.
     * @param value - spend in CNY.
     * @param currency - currency symbol.
     * @returns the amount, or null for a missing figure.
     */
    function spentMoney(value, currency) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
      if (value < 1) return currency + value.toFixed(4)
      const [whole, fraction] = value.toFixed(2).split('.')
      return currency + group(whole) + '.' + fraction
    }

    /**
     * Format an estimate: `≈` plus two significant digits, so a guess never
     * wears the precision of the exact figures beside it.
     * @param value - estimated spend in CNY.
     * @param currency - currency symbol.
     * @returns the estimated amount, or null when there is nothing to price.
     */
    function estimateMoney(value, currency) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
      const digits = value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4
      const rounded = Number(value.toFixed(digits))
      if (rounded === 0) return '≈<' + currency + '0.0001'
      return '≈' + currency + rounded.toFixed(digits)
    }

    /**
     * Compact token count for the tooltip.
     * @param value - token count.
     * @returns a short figure such as 12.3K.
     */
    function tokens(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? value : 0
      if (n < 1000) return String(n)
      if (n < 1e6) return (Math.round(n / 100) / 10).toFixed(1) + 'K'
      return (Math.round(n / 1e5) / 10).toFixed(1) + 'M'
    }

    /**
     * Whether the given instant falls in the tariff's peak window.
     * @param now - epoch milliseconds.
     * @param pricing - the projection's tariff description.
     * @returns true for the peak tariff.
     */
    function isPeak(now, pricing) {
      try {
        const shifted = new Date(now + 8 * 3600 * 1000)
        const date = shifted.toISOString().slice(0, 10)
        if (pricing.weekendValley !== false) {
          const weekday = shifted.getUTCDay()
          if (weekday === 0 || weekday === 6) return false
        }
        if (Array.isArray(pricing.holidays) && pricing.holidays.includes(date)) return false
        const hour = shifted.getUTCHours()
        for (const pair of Array.isArray(pricing.peakHours) ? pricing.peakHours : []) {
          if (hour >= pair[0] && hour < pair[1]) return true
        }
      } catch (error) {
        return false
      }
      return false
    }

    /**
     * Price the next request's prompt plus its expected output.
     * @param promptTokens - tokens the next prompt is expected to bill.
     * @param pricing - the projection's tariff description.
     * @param model - the route the next request will use; empty when unknown.
     * @param hitRatio - observed prompt cache-hit share, 0..1.
     * @param outputTokens - expected completion tokens.
     * @returns estimated CNY, or null when the prompt size or route is unknown.
     */
    function estimateCost(promptTokens, pricing, model, hitRatio, outputTokens) {
      if (typeof promptTokens !== 'number' || !Number.isFinite(promptTokens) || promptTokens <= 0) return null
      // An unknown route means an unknown tariff. Guessing the cheapest tier
      // would quietly understate a pro-model request, so show no estimate.
      if (typeof model !== 'string' || model === '') return null
      const models = pricing.models && typeof pricing.models === 'object' ? pricing.models : {}
      const needle = model.toLowerCase()
      const keys = Object.keys(models).filter(key => key !== '_default').sort((a, b) => b.length - a.length)
      let price = models[model]
      if (price === undefined) {
        for (const key of keys) {
          if (needle.includes(key.toLowerCase())) { price = models[key]; break }
        }
      }
      if (price === undefined) price = models._default
      if (price === undefined) return null
      const tier = isPeak(Date.now(), pricing) ? 1 : 0
      const ratio = typeof hitRatio === 'number' && hitRatio >= 0 && hitRatio <= 1 ? hitRatio : 0
      const promptCost = (promptTokens * ((1 - ratio) * price.miss[tier] + ratio * price.hit[tier])) / 1e6
      const outputCost = ((outputTokens || 0) * price.out[tier]) / 1e6
      return promptCost + outputCost
    }

    /** One labelled figure in the line. */
    function figure(key, label, value) {
      return h('span', { key, className: 'Dcm-item' },
        h('span', { className: 'Dcm-key' }, label),
        h('span', { className: 'Dcm-value' }, value))
    }

    /**
     * The composer-dock spend line.
     * @param props - slot props, plus the locale seat the owner passes.
     */
    function CostMeter(props) {
      const useProjection = props.useProjection
      const spent = useProjection('costMeter')
      const pressure = useProjection('contextPressure')
      // Peak/off-peak and the finished-turn state move with the wall clock, so
      // the line re-reads the tariff once a minute even without new events.
      const [, tick] = React.useState(0)
      React.useEffect(() => {
        const id = setInterval(() => { tick(n => n + 1) }, 60_000)
        return () => { clearInterval(id) }
      }, [])
      const t = typeof props.t === 'function'
        ? props.t
        : key => ({ estimate: zh.estimate, turn: zh.turn, session: zh.session, unknown: zh.unknown })[key] ?? key

      // A brand-new Session stays clean until its first Turn opens; from then
      // on the row persists for this Session.
      if (spent === undefined || spent === null) return null
      if (spent.session.requests === 0 && spent.turn.number === 0) return null

      const currency = typeof spent.currency === 'string' ? spent.currency : '¥'
      const projected = pressure === undefined || pressure === null ? undefined : pressure.projectedTokens
      const estimate = estimateCost(
        projected, spent.pricing, spent.model, spent.estimate.hitRatio, spent.estimate.outputTokens,
      )
      const estimateText = estimateMoney(estimate, currency)
      const turnText = spentMoney(spent.turn.cost, currency) ?? t('unknown')
      const sessionText = spentMoney(spent.session.cost, currency) ?? t('unknown')
      const inflight = spent.turn.inflight === true
      const priceTier = isPeak(Date.now(), spent.pricing) ? t('peak') : t('valley')

      const detail = [
        ...estimateText === null ? [] : [t('tipEstimate', { value: estimateText })],
        t('tipSession', { value: sessionText }),
        t('tipTurn', { value: turnText }),
        t('tipLast', { value: spentMoney(spent.estimate.lastCost, currency) ?? t('unknown') }),
        t('tipRequests', { count: spent.session.requests }),
        t('tipTokens', {
          miss: tokens(spent.session.missTokens + spent.session.writeTokens),
          hit: tokens(spent.session.hitTokens),
          out: tokens(spent.session.outTokens),
        }),
        spent.estimate.hitRatio > 0
          ? t('tipBasis', { percent: Math.round(spent.estimate.hitRatio * 100) })
          : t('tipBasisNone'),
        ...inflight ? [t('tipInflight')] : [],
        priceTier,
      ].join('\n')

      const items = []
      if (estimateText === null) {
        items.push(h('span', { key: 'estimate', className: 'Dcm-item', title: t('tipPending') },
          h('span', { className: 'Dcm-key' }, t('estimate')),
          h('span', { className: 'Dcm-value' }, t('unknown'))))
      } else {
        items.push(figure('estimate', t('estimate'), estimateText))
      }
      items.push(h('span', { key: 'sep1', className: 'Dcm-sep', 'aria-hidden': true }, '·'))
      // `+` marks that the request on the wire is not billed yet.
      items.push(figure('turn', t('turn'), inflight ? turnText + '+' : turnText))
      items.push(h('span', { key: 'sep2', className: 'Dcm-sep', 'aria-hidden': true }, '·'))
      items.push(figure('session', t('session'), sessionText))

      return h('span', {
        className: 'Dcm-root',
        role: 'group',
        'aria-label': t('aria'),
        title: detail,
      }, items)
    }

    /**
     * Register the dictionaries, the stylesheet and the dock entry.
     * @param ctx - the client plugin context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'cost-gauge: dictionaries')
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {}
        const tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-cost-gauge'
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 'cost-gauge: stylesheet')
      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock',
        id: 'cost-gauge',
        order: 2,
        locale: NS,
      }, CostMeter))
    }

    return { inject: ['slots', 'locale'], apply }
  },
})