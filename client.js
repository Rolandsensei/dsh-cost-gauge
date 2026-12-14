/**
 * Client half of `dsh-cost-gauge`: the live spend line under the composer and
 * the detail panel it opens.
 *
 * Every figure comes from a Host-computed projection, so the browser never
 * folds session events itself. `costMeter` carries exact, already-priced spend
 * from provider-reported usage plus a bounded ledger (per-model split, recent
 * requests, peak/valley split); `contextPressure` carries what the next
 * request's prompt will cost. Their product is the estimate, and it is
 * rendered as an estimate (`≈`) while the exact figures keep four decimals.
 */

window.__ModuleLoader__.load({
  id: 'dsh-cost-gauge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // Optional: a portal keeps the panel clear of the composer's overflow. When
    // the loader hands out no react-dom, the panel degrades to an absolutely
    // positioned sibling instead of failing the whole plugin.
    let createPortal = null
    try {
      const dom = require('react-dom')
      if (dom !== null && typeof dom.createPortal === 'function') createPortal = dom.createPortal
    } catch (error) {
      createPortal = null
    }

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
      open: '点击查看明细',
      panel: '额度花费明细',
      panelHint: '点这一行展开，Esc 关闭',
      total: '会话累计',
      nextShort: '下次预计',
      lastShort: '上次请求',
      count: '{count} 次请求',
      tokenTitle: 'Token 用量',
      bInput: '未命中输入',
      bWrite: '写缓存',
      bHit: '缓存命中',
      bOut: '输出',
      hitRate: '缓存命中率',
      modelTitle: '按模型',
      recentTitle: '最近请求',
      empty: '还没有已完成的请求',
      tierNow: '当前时段',
      untilPeak: '{min} 分钟后进入高峰',
      untilValley: '{min} 分钟后回到闲时',
      nextPeak: '高峰',
      nextValley: '闲时',
      budgetTitle: '预算',
      budgetTurn: '本轮',
      budgetSession: '会话',
      over: '已超出预算',
      precision: '已花精确 · 下次估算',
      noRoute: '未知模型，暂不估算',
      peakTag: '峰',
      untilPeakH: '{h} 小时 {m} 分钟后进入高峰',
      untilValleyH: '{h} 小时 {m} 分钟后回到闲时',
      warnDefault: '当前模型不在价目表里，费用按默认档估算，可能偏高或偏低',
      warnForeign: '当前路由不是 {provider}，内置价目可能不适用',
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
      open: 'Click for details',
      panel: 'Credit spend details',
      panelHint: 'Click this line to expand; Esc closes',
      total: 'Session total',
      nextShort: 'Next',
      lastShort: 'Last request',
      count: '{count} requests',
      tokenTitle: 'Tokens',
      bInput: 'uncached in',
      bWrite: 'cache write',
      bHit: 'cache hit',
      bOut: 'output',
      hitRate: 'Cache hit rate',
      modelTitle: 'By model',
      recentTitle: 'Recent requests',
      empty: 'No completed request yet',
      tierNow: 'Tariff',
      untilPeak: 'Peak in {min} min',
      untilValley: 'Off-peak in {min} min',
      nextPeak: 'peak',
      nextValley: 'off-peak',
      budgetTitle: 'Budget',
      budgetTurn: 'turn',
      budgetSession: 'session',
      over: 'over budget',
      precision: 'spent exact · next estimated',
      noRoute: 'Unknown route; no estimate',
      peakTag: 'P',
      untilPeakH: 'Peak in {h}h {m}m',
      untilValleyH: 'Off-peak in {h}h {m}m',
      warnDefault: 'This model is not in the tariff table; costs use the default tier',
      warnForeign: 'This route is not {provider}; the built-in tariff may not apply',
    }

    const CSS = `
.Dcm-root{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;
 color:var(--dsw-alias-label-tertiary);font-family:inherit;
 font-size:var(--dsh-content-font-size-secondary,13px);
 line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));
 font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;
 border-radius:6px;padding:0 4px;margin:0 -4px;outline:none}
.Dcm-item{display:inline-flex;align-items:center}
.Dcm-key{margin-right:4px}
.Dcm-value{color:var(--dsw-alias-label-primary);font-weight:500}
.Dcm-warn{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-primary))}
.Dcm-sep{color:var(--dsw-alias-label-dimmed,var(--dsw-alias-label-tertiary))}
@media (hover:hover){.Dcm-root:hover{color:var(--dsw-alias-label-secondary);
 background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}}
.Dcm-root:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary,#4d6bfe)}
.Dcm-panel{box-sizing:border-box;width:340px;max-width:calc(100vw - 24px);
 max-height:min(72vh,620px);overflow-y:auto;overscroll-behavior:contain;z-index:60;
 scrollbar-width:thin;text-align:left;white-space:normal;
 background:var(--dsw-alias-tooltip-bg,var(--dsw-alias-bg-layer-2,#1f1f24));
 color:var(--dsw-alias-label-primary,#f2f2f2);
 border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:10px;
 padding:11px 12px 9px;box-shadow:0 10px 30px rgba(0,0,0,.3);
 font-size:12px;line-height:1.55;font-variant-numeric:tabular-nums}
.Dcm-panel-inline{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(100% + 8px)}
.Dcm-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.Dcm-big{font-size:19px;font-weight:600;letter-spacing:-.01em}
.Dcm-sub{color:var(--dsw-alias-label-tertiary);font-size:11px}
.Dcm-h{color:var(--dsw-alias-label-tertiary);font-size:11px;margin:8px 0 3px}
.Dcm-hr{height:1px;background:var(--dsw-alias-border-l2,rgba(127,127,127,.2));margin:9px 0 0}
.Dcm-prow{display:flex;align-items:center;justify-content:space-between;gap:10px}
.Dcm-pname{color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis}
.Dcm-pval{flex:none;color:var(--dsw-alias-label-primary)}
.Dcm-dim{color:var(--dsw-alias-label-tertiary)}
.Dcm-bar{height:4px;border-radius:2px;margin:3px 0 1px;
 background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.18));overflow:hidden}
.Dcm-fill{height:100%;border-radius:2px;background:var(--dsw-alias-brand-primary,#4d6bfe)}
.Dcm-fill-dim{background:var(--dsw-alias-brand-primary,#4d6bfe);opacity:.42}
.Dcm-tag{display:inline-block;margin-left:6px;padding:0 4px;border-radius:3px;font-size:10px;
 color:var(--dsw-alias-state-warn-primary,#e0a030);
 background:var(--dsw-alias-state-warn-tertiary,rgba(224,160,48,.14))}
.Dcm-recent{display:flex;align-items:center;justify-content:space-between;gap:8px;
 padding:1px 0;color:var(--dsw-alias-label-secondary)}
.Dcm-foot{margin-top:10px;color:var(--dsw-alias-label-tertiary);font-size:11px}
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
     * Compact token count for the panel.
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
     * Shorten a provider route id for the ledger rows.
     * @param model - route id.
     * @returns the id without the vendor prefix.
     */
    function shortModel(model) {
      if (typeof model !== 'string' || model === '') return '*'
      return model.replace(/^deepseek-/, '')
    }

    /**
     * Wall-clock label for one request.
     * @param ms - epoch milliseconds.
     * @returns HH:MM:SS, or an empty string for a missing timestamp.
     */
    function clock(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
      try {
        return new Date(ms).toLocaleTimeString(undefined, {
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        })
      } catch (error) {
        return ''
      }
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
     * Find the next tariff switch within the coming week.
     * @param now - epoch milliseconds.
     * @param pricing - the projection's tariff description.
     * @returns minutes until the switch and the tier it switches to, or null.
     */
    function nextSwitch(now, pricing) {
      const current = isPeak(now, pricing)
      const HOUR = 3_600_000
      // Windows are hour-aligned, so walk whole hours first and only then
      // refine inside the hour that actually flips: ~250 checks instead of the
      // 11520 a flat minute scan costs on every render.
      for (let hour = 1; hour <= 8 * 24; hour += 1) {
        if (isPeak(now + hour * HOUR, pricing) === current) continue
        const hourStart = now + (hour - 1) * HOUR
        for (let minute = 1; minute <= 60; minute += 1) {
          if (isPeak(hourStart + minute * 60_000, pricing) !== current) {
            return { minutes: (hour - 1) * 60 + minute, toPeak: !current }
          }
        }
        return { minutes: hour * 60, toPeak: !current }
      }
      return null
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
    function figure(key, label, value, warn) {
      return h('span', { key, className: 'Dcm-item' },
        h('span', { className: 'Dcm-key' }, label),
        h('span', { className: warn ? 'Dcm-value Dcm-warn' : 'Dcm-value' }, value))
    }

    /** Heading above one panel section. */
    function heading(key, text) {
      return h('div', { key, className: 'Dcm-h' }, text)
    }

    /**
     * One name/value row, optionally with a proportional bar.
     * @param key - React key.
     * @param name - left-hand label.
     * @param value - right-hand value.
     * @param share - 0..1 bar fill, omitted for a plain row.
     * @param dim - render the bar in the muted color.
     */
    function row(key, name, value, share, dim) {
      const children = [
        h('div', { key: 'r', className: 'Dcm-prow' },
          h('span', { className: 'Dcm-pname' }, name),
          h('span', { className: 'Dcm-pval' }, value)),
      ]
      if (typeof share === 'number') {
        children.push(h('div', { key: 'b', className: 'Dcm-bar' },
          h('div', {
            className: dim ? 'Dcm-fill Dcm-fill-dim' : 'Dcm-fill',
            style: { width: Math.max(1, Math.min(100, Math.round(share * 100))) + '%' },
          })))
      }
      return h('div', { key }, children)
    }

    /**
     * The composer-dock spend line and its detail panel.
     * @param props - slot props, plus the locale seat the owner passes.
     */
    function CostMeter(props) {
      const useProjection = props.useProjection
      const spent = useProjection('costMeter')
      const pressure = useProjection('contextPressure')
      // Peak/off-peak and the countdown move with the wall clock, so the line
      // re-reads the tariff twice a minute even without new events.
      const [, tick] = React.useState(0)
      const [open, setOpen] = React.useState(false)
      const [pos, setPos] = React.useState(null)
      // Measured, not read during render: the dock is wide in a maximized
      // window and cramped when the window is snapped to a side.
      const [narrow, setNarrow] = React.useState(false)
      const root = React.useRef(null)
      const panel = React.useRef(null)
      React.useEffect(() => {
        const id = setInterval(() => { tick(n => n + 1) }, 30_000)
        return () => { clearInterval(id) }
      }, [])
      React.useEffect(() => {
        const measure = () => {
          setNarrow(typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 760)
        }
        measure()
        window.addEventListener('resize', measure)
        return () => { window.removeEventListener('resize', measure) }
      }, [])

      const dict = typeof props.t === 'function'
        ? props.t
        : (key, params) => {
          let text = zh[key] ?? key
          if (params !== null && typeof params === 'object') {
            for (const [name, value] of Object.entries(params)) {
              text = text.split('{' + name + '}').join(String(value))
            }
          }
          return text
        }
      const t = dict

      /**
       * Anchor the portalled panel over the line, clamped to the viewport.
       */
      const place = React.useCallback(() => {
        const node = root.current
        if (node === null || typeof node.getBoundingClientRect !== 'function') return
        const rect = node.getBoundingClientRect()
        const width = Math.min(340, window.innerWidth - 24)
        const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2))
        setPos({ left, bottom: Math.max(12, window.innerHeight - rect.top + 8), width })
      }, [])

      React.useEffect(() => {
        if (!open) return undefined
        place()
        const onDown = (event) => {
          const target = event.target
          if (root.current !== null && root.current.contains(target)) return
          if (panel.current !== null && panel.current.contains(target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') {
            setOpen(false)
            if (root.current !== null) root.current.focus()
          }
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
        }
      }, [open, place])

      // A brand-new Session stays clean until its first Turn opens; from then
      // on the row persists for this Session.
      if (spent === undefined || spent === null) return null
      if (spent.session.requests === 0 && spent.turn.number === 0) return null

      const display = spent.display ?? { mode: 'full', hideEstimate: false, minSessionCost: 0, autoCompact: true }
      const budget = spent.budget ?? { turn: 0, session: 0 }
      const currency = typeof spent.currency === 'string' ? spent.currency : '¥'
      if (spent.session.cost < (display.minSessionCost || 0)) return null

      const projected = pressure === undefined || pressure === null ? undefined : pressure.projectedTokens
      const estimate = estimateCost(
        projected, spent.pricing, spent.model, spent.estimate.hitRatio, spent.estimate.outputTokens,
      )
      const estimateText = estimateMoney(estimate, currency)
      const turnText = spentMoney(spent.turn.cost, currency) ?? t('unknown')
      const sessionText = spentMoney(spent.session.cost, currency) ?? t('unknown')
      const inflight = spent.turn.inflight === true
      const peakNow = isPeak(Date.now(), spent.pricing)
      const priceTier = peakNow ? t('peak') : t('valley')
      const turnOver = budget.turn > 0 && spent.turn.cost > budget.turn
      const sessionOver = budget.session > 0 && spent.session.cost > budget.session
      const compact = display.mode === 'compact'
        || display.hideEstimate === true
        || (display.autoCompact !== false && narrow)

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
        t('open'),
      ].join('\n')

      const items = []
      if (!compact) {
        if (estimateText === null) {
          items.push(h('span', { key: 'estimate', className: 'Dcm-item', title: t('tipPending') },
            h('span', { className: 'Dcm-key' }, t('estimate')),
            h('span', { className: 'Dcm-value' }, t('unknown'))))
        } else {
          items.push(figure('estimate', t('estimate'), estimateText))
        }
        items.push(h('span', { key: 'sep1', className: 'Dcm-sep', 'aria-hidden': true }, '·'))
      }
      // `+` marks that the request on the wire is not billed yet.
      items.push(figure('turn', t('turn'), inflight ? turnText + '+' : turnText, turnOver))
      items.push(h('span', { key: 'sep2', className: 'Dcm-sep', 'aria-hidden': true }, '·'))
      items.push(figure('session', t('session'), sessionText, sessionOver))

      let overlay = null
      if (open) {
        const body = h(Detail, {
          view: spent,
          currency,
          t,
          now: Date.now(),
          estimateText,
          peakNow,
          turnOver,
          sessionOver,
        })
        overlay = createPortal === null
          ? h('div', {
            key: 'panel',
            ref: panel,
            className: 'Dcm-panel Dcm-panel-inline',
            role: 'dialog',
            'aria-label': t('panel'),
            onClick: event => event.stopPropagation(),
          }, body)
          : createPortal(h('div', {
            key: 'panel',
            ref: panel,
            className: 'Dcm-panel',
            role: 'dialog',
            'aria-label': t('panel'),
            style: {
              position: 'fixed',
              left: (pos?.left ?? 12) + 'px',
              bottom: (pos?.bottom ?? 80) + 'px',
              width: (pos?.width ?? 340) + 'px',
              visibility: pos === null ? 'hidden' : 'visible',
            },
          }, body), document.body)
      }

      return h('span', {
        ref: root,
        className: 'Dcm-root',
        role: 'button',
        tabIndex: 0,
        'aria-label': t('aria') + ' · ' + sessionText,
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        title: detail,
        onClick: () => { setOpen(value => !value) },
        onKeyDown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setOpen(value => !value)
          }
        },
      }, items, overlay)
    }

    /**
     * The detail panel: totals, token buckets, per-model split, recent ledger
     * and the tariff/budget footer.
     * @param props - the figures read from the projection plus the clock.
     */
    function Detail(props) {
      const { view, currency, t, now, estimateText, peakNow, turnOver, sessionOver } = props
      const session = view.session
      const budget = view.budget ?? { turn: 0, session: 0 }
      const prompt = session.missTokens + session.hitTokens + session.writeTokens
      const buckets = [
        { key: 'input', label: t('bInput'), value: session.missTokens },
        { key: 'write', label: t('bWrite'), value: session.writeTokens },
        { key: 'hit', label: t('bHit'), value: session.hitTokens },
        { key: 'out', label: t('bOut'), value: session.outTokens },
      ]
      const bucketMax = Math.max(1, ...buckets.map(b => b.value))
      const hitShare = prompt > 0 ? session.hitTokens / prompt : 0
      const models = Array.isArray(view.breakdown?.models) ? view.breakdown.models.slice(0, 3) : []
      const modelMax = Math.max(1, ...models.map(m => m.cost))
      const recent = Array.isArray(view.breakdown?.recent) ? view.breakdown.recent : []
      const next = nextSwitch(now, view.pricing)
      const money = value => spentMoney(value, currency) ?? t('unknown')

      const children = [
        h('div', { key: 'top', className: 'Dcm-top' },
          h('div', null,
            h('div', { className: 'Dcm-sub' }, t('total')),
            h('div', { className: 'Dcm-big' + (sessionOver ? ' Dcm-warn' : '') }, money(session.cost))),
          h('div', { className: 'Dcm-sub', style: { textAlign: 'right' } },
            t('count', { count: session.requests }),
            h('div', null, tokens(session.tokens) + ' tok'))),
        h('div', { key: 'hr0', className: 'Dcm-hr' }),

        h('div', { key: 'r1', className: 'Dcm-prow' },
          h('span', { className: 'Dcm-pname' }, t('nextShort')),
          h('span', { className: 'Dcm-pval' }, estimateText ?? (view.model === '' ? t('noRoute') : t('unknown')))),
        h('div', { key: 'r2', className: 'Dcm-prow' },
          h('span', { className: 'Dcm-pname' }, t('turn')),
          h('span', { className: 'Dcm-pval' + (turnOver ? ' Dcm-warn' : '') }, money(view.turn.cost))),
        h('div', { key: 'r3', className: 'Dcm-prow' },
          h('span', { className: 'Dcm-pname' }, t('lastShort')),
          h('span', { className: 'Dcm-pval Dcm-dim' },
            money(view.estimate.lastCost) + ' · ' + shortModel(view.model || '*'))),

        h('div', { key: 'hr1', className: 'Dcm-hr' }),
        heading('h1', t('tokenTitle')),
        ...buckets.map(b => row(
          'b-' + b.key, b.label, tokens(b.value), b.value / bucketMax, b.key === 'hit' || b.key === 'write',
        )),
        row('hit', t('hitRate'), Math.round(hitShare * 100) + '%', hitShare),
        h('div', { key: 'prec', className: 'Dcm-sub' }, t('precision')),
      ]

      if (models.length > 0) {
        children.push(h('div', { key: 'hr2', className: 'Dcm-hr' }), heading('h2', t('modelTitle')))
        for (const entry of models) {
          children.push(row(
            'm-' + entry.model,
            shortModel(entry.model) + ' · ' + t('count', { count: entry.requests }),
            money(entry.cost),
            entry.cost / modelMax,
          ))
        }
      }

      children.push(h('div', { key: 'hr3', className: 'Dcm-hr' }), heading('h3', t('recentTitle')))
      if (recent.length === 0) {
        children.push(h('div', { key: 'empty', className: 'Dcm-sub' }, t('empty')))
      } else {
        for (const [index, entry] of recent.entries()) {
          children.push(h('div', { key: 'recent-' + index, className: 'Dcm-recent' },
            h('span', null,
              h('span', { className: 'Dcm-dim' }, clock(entry.at) + '  '),
              shortModel(entry.model),
              ...entry.peak ? [h('span', { key: 'p', className: 'Dcm-tag' }, t('peakTag'))] : []),
            h('span', { className: 'Dcm-pval' }, money(entry.cost))))
        }
      }

      const budgetShown = budget.turn > 0 || budget.session > 0
      const foot = [t('tierNow') + ' · ' + (peakNow ? t('peak') : t('valley'))]

      // Adapt to whatever route the session is actually on: when the tariff is
      // a guess or describes another provider, say so instead of implying the
      // numbers are exact.
      const pricing = view.pricing ?? {}
      if (pricing.foreign === true) {
        children.push(h('div', { key: 'warn-route', className: 'Dcm-foot Dcm-warn' },
          t('warnForeign', { provider: pricing.expectedProvider ?? 'deepseek' })))
      }
      if (pricing.match === 'default') {
        children.push(h('div', { key: 'warn-price', className: 'Dcm-foot Dcm-warn' }, t('warnDefault')))
      }
      if (next !== null) {
        // Past ninety minutes a raw minute count stops being readable.
        if (next.minutes >= 90) {
          const hours = Math.floor(next.minutes / 60)
          foot.push(t(next.toPeak ? 'untilPeakH' : 'untilValleyH', { h: hours, m: next.minutes % 60 }))
        } else {
          foot.push(t(next.toPeak ? 'untilPeak' : 'untilValley', { min: next.minutes }))
        }
      }
      children.push(h('div', { key: 'foot', className: 'Dcm-foot' }, foot.join(' · ')))

      if (budgetShown) {
        const limit = value => (value < 0.01 ? currency + value.toFixed(4) : currency + value.toFixed(2))
        const over = [turnOver ? t('budgetTurn') : null, sessionOver ? t('budgetSession') : null].filter(Boolean)
        children.push(h('div', { key: 'budget', className: 'Dcm-foot' + (over.length > 0 ? ' Dcm-warn' : '') },
          t('budgetTitle') + ' · '
          + (budget.turn > 0 ? t('budgetTurn') + ' ' + limit(budget.turn) : '')
          + (budget.turn > 0 && budget.session > 0 ? ' · ' : '')
          + (budget.session > 0 ? t('budgetSession') + ' ' + limit(budget.session) : '')
          + (over.length > 0 ? ' · ' + t('over') : '')))
      }

      return children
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
