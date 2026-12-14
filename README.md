# dsh-cost-gauge · 花费额度计

[![license](https://img.shields.io/github/license/Rolandsensei/dsh-cost-gauge)](https://github.com/Rolandsensei/dsh-cost-gauge/blob/main/LICENSE)

> 包名与仓库名是 **dsh-cost-gauge**，插件显示名是「花费额度计」（Cost gauge）。

给 DeepSeek Harness 的输入框加一行实时花费：**下次**请求预计要花多少、**本轮**已经花了多少、**本会话**累计花了多少，按人民币和 DeepSeek 峰谷价计。

```
下次 ≈¥0.046 · 本轮 ¥0.0132+ · 会话 ¥0.2134
```

> 位置：消息输入框卡片正下方那一行，紧挨在上下文占用环的右边。末尾的 `+` 表示还有一次请求正在飞、尚未计费。**点这一行**（或键盘 Enter / 空格）展开明细面板，Esc 或点面板外关闭。

---

## 为什么需要它

DeepSeek 的 API 是**峰谷定价**（北京时间工作日 9–12、14–18 为高峰，价格为空闲时段的 2 倍），而长会话里绝大部分提示词是**缓存命中**（价格是未命中的 1/30）。这两个乘数叠在一起，同一个操作在不同时段、不同会话阶段的真实花费能差十倍以上——只看余额变动是看不出来的。

这一行把三件事放在你每次打字的视线范围内：**发出去这一下大概多少钱**、**这一轮已经花了多少**、**这个会话累计多少**。

## 三个数字的口径

| 位置 | 含义 | 精度 |
| --- | --- | --- |
| **下次** | 下一次请求预计花费 = 下一次请求的提示词 token × 当前时段单价（按本会话实测缓存命中率加权）+ 预计输出 | **估计**：带 `≈`，只保留两位有效数字 |
| **本轮** | 当前这一轮真正花掉的钱；请求进行中时带 `+` | **精确**：一元以下固定 4 位小数 |
| **会话** | 本会话累计 | 同上 |

- **已花是精确值**：Host 端注册一个 `costMeter` 会话投影，只折叠持久会话日志里的 `turn/start`、`step/start`、`step/end`、`request/context`、`assistant/message`，按消息携带的真实 token 用量（未命中输入 / 缓存写入 / 缓存命中 / 输出）逐次请求计价。每次请求用它**完成那一刻**的时段价，金额以 1e-8 元整数单位累加。恢复会话、fork、冷启动重算的结果一致。
- **预测会自我校准**：提示词单价按本会话实测的缓存命中率加权；预计输出取最近 5 次请求的**平均输出**（不足 3 次样本时用 `estimateOutputTokens`，默认 1200），所以长回答的会话不会被一个固定常数低估。
- **粒度是一次模型请求**：用量由 provider 在请求完成后上报，流式输出期间这一行不会变——这不是插件偷懒，是数据源的上限。
- **悬停**仍有精简提示；完整明细点开面板看。

## 明细面板

点这一行展开，面板里的数字都来自同一个投影，不额外请求、不读凭证：

| 区块 | 内容 |
| --- | --- |
| 会话累计 | 总花费、请求次数、会话 token 总量；超出预算时变色 |
| 三个数字 | 下次预计、本轮、上次请求（附所用模型） |
| Token 用量 | 未命中输入 / 写缓存 / 缓存命中 / 输出四段条形，加一条缓存命中率 |
| 按模型 | 每个路由的花费与请求数（超过 8 个路由时最便宜的折进 `*`） |
| 最近请求 | 最近 6 次：完成时刻、模型、花费，高峰时段完成的带 `峰` 标 |
| 页脚 | 当前时段、距峰谷切换还有多少分钟，以及预算上限 |

## 会话的口径

「会话」只统计**这个会话自己**的模型请求。子代理、`workflow` 里的 `agent()` 各自是独立会话、独立日志，不计入这里——多 Agent 会话看到的会话金额是一个下界。

## 计价

内置 DeepSeek 价目（人民币 / 百万 token，`[闲时价, 高峰价]`）：

| 模型 | 缓存命中 | 未命中输入 | 输出 |
| --- | --- | --- | --- |
| deepseek-v4-pro | 0.15 / 0.3 | 4.5 / 9 | 13.5 / 27 |
| deepseek-v4-flash、deepseek-flash、其它 | 0.02 / 0.04 | 1 / 2 | 4 / 8 |

`inputTokens`（未命中输入）与 `cacheWriteTokens`（写缓存）都按未命中价计费，但分开记账，合计不会重复。

高峰时段为**北京时间工作日** 09:00–12:00、14:00–18:00；周末、法定节假日全天按闲时价。法定节假日表内置 2026 年，新一年公布后可用 `config.holidays` 覆盖。

## 自动适配

装了什么模型、什么代理插件都不用改代码，插件自己判断数字可不可信：

| 场景 | 行为 |
| --- | --- |
| 路由 id 就是价目表的键（`deepseek-v4-pro`） | `match: exact`，直接按该档计费 |
| 带版本后缀（`deepseek-v4.1-flash-1017`）或厂商前缀（`vendor/deepseek-v4-pro-0711`） | `match: known` / `family`，按 `flash` / `pro` 家族关键字归到正确档 |
| 完全不认识的模型 | `match: default`，按默认档计费，**面板明确写出「当前模型不在价目表里，费用按默认档估算」** |
| 路由 provider 不是内置价目描述的（默认 `deepseek`） | `pricing.foreign`，面板提示「内置价目可能不适用」 |
| 窗口宽度 < 760px | 自动切成紧凑行（只留「本轮 · 会话」），`display.autoCompact: false` 可关 |

这些判断都在**本地**完成：插件不联网、不读任何其它插件的配置或存储。跨插件"猜"别家的价目会互相污染，也会让账目无法复现，所以这里只做"认得出就精确、认不出就说明白"。

## 安装

1. **插件市场**（[dsh-market](https://github.com/dsh-market/dsh-market) / DSH 自带「插件 → 发现」）：搜索 **Cost gauge**（或 `dsh-cost-gauge`），一键安装。
   已收录于 [awesome-dsh-plugin 精选目录](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22472)（PR 已合并）。
2. **npm**：`dsh-cost-gauge`（包已就绪，尚未发布到 npm 公共源；上线前请用下面的预打包）。
3. **预构建包**：直接装[最新 Release](https://github.com/Rolandsensei/dsh-cost-gauge/releases/latest/download/dsh-cost-gauge.tgz) 里的 `dsh-cost-gauge.tgz`。
4. **手动**：把本仓库克隆到本地，在 **设置 → 插件 → 添加插件** 选择该目录；或让 agent 用 `plugin_manager` 的 `install_bundle` 指向该绝对目录。
5. 装完**刷新页面**，打开任意会话即可看到这一行（已有用量的会话会直接显示累计值）。

不需要构建：仓库里就是加载器直接读的 ESM 源码，没有依赖、没有安装脚本。

## 配置

在 profile 的 `cordis.patch.yml` 里给 `cost-gauge` 这一行加 `config`（不写就用内置值）：

```yaml
- id: cost-gauge
  name: dsh-cost-gauge
  config:
    currency: '¥'
    estimateOutputTokens: 1200        # 样本不足 3 次时的预计输出 token 数
    models:                            # CNY / 百万 token，[闲时价, 高峰价]
      deepseek-v4-pro: { hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] }
      _default: { hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] }
    peakHours: [[9, 12], [14, 18]]     # 北京时间整点区间，左闭右开
    weekendValley: true                # 周末全天闲时价
    holidays: ['2026-10-01']           # 全天闲时价的日期
    mode: full                         # full | compact（compact 只留本轮与会话）
    hideEstimate: false                # 只想看已花的钱时关掉「下次」
    minSessionCost: 0                  # 会话花费没到这个数时不显示这一行
    autoCompact: true                  # 窄屏自动切换紧凑行
    provider: deepseek                 # 内置价目描述的 provider，用于标识异物路由
    budget:                            # 0 = 不启用；超出时数字变警示色
      turn: 0.5
      session: 5
```

模型按子串匹配（最长命中优先），参见上面的「自动适配」。取不到当前路由模型时「下次」显示 `—`，而不是猜一个最便宜的档。

## 已知限制

- 用量只来自 provider 上报，**流式期间没有中间数字**。
- 「会话」不含子代理与 workflow 子 agent 的花费。
- 内置价目是 DeepSeek 官方公开价，**官方调价后需要更新**（或用 `config.models` 覆盖）。
- 法定节假日表只覆盖 2026 年，之后需要补 `config.holidays`。
- 这是**参考值**，不是账单：实际扣费以 DeepSeek 控制台为准。

## 实现

- Host 半（`index.js`）：在 `ctx.sessionProjections` 上注册 `costMeter` 投影，纯函数折叠日志，`stateVersion: 3`，`wire.summary: false`（不进会话列表摘要）。除三个总数外还维护**有界账本**：最近 20 次请求、最多 8 个路由的分账、最近 5 次输出长度、峰/闲时分账——都有上限，因为投影状态要按 JSON 落盘。
- Client 半（`client.js`）：在 `conversation.composer.dock` 插槽注册一行，通过 `useProjection('costMeter')` 与 `useProjection('contextPressure')` 读值；面板用 `react-dom` 的 portal 挂到 `body`（拿不到时降级为定位在行上方的同级元素），样式只用主题 token，文案走 `ctx.locale`。
- 零运行时依赖，不 import 任何 `@deepseek-ai/*` 包；`react` / `react-dom` 由宿主提供。
- 测试：`node --test test/*.test.js`（计价、峰谷、节假日、模型族匹配、价目匹配分级、跨 provider 标记、账本上限、状态校验、客户端渲染与紧凑模式，共 19 个用例）。

---

## English

A live spend line for the DeepSeek Harness composer: what the **next** request is likely to cost, what the **current turn** has spent, and the **session** total, priced in CNY with DeepSeek's peak/off-peak (峰谷) tariff.

```
Next ≈¥0.046 · Turn ¥0.0132+ · Session ¥0.2134
```

It sits right under the composer card, beside the context-occupancy ring; a trailing `+` means a request is in flight and not billed yet. **Click the line** (or focus it and press Enter / Space) for the detail panel — session total, the four token buckets with the cache-hit rate, a per-model split, the last six requests with their tariff tag, the current tariff with a countdown to the next switch, and any budget you configured.

- **Spent is exact.** A `costMeter` session projection folds only durable events (`turn/start`, `step/start`, `step/end`, `request/context`, `assistant/message`) and prices each request from provider-reported token usage at the tariff in force when that request completed. Integer 1e-8-CNY units, replayable across resume, fork and cold restore.
- **The ledger is bounded.** The state keeps the last 20 requests, at most 8 model keys (the cheapest fold into `*`), the last 5 completion lengths and the peak/valley split — the projection state is persisted as JSON.
- **The estimate is an estimate.** Prompt tokens come from the kernel's `contextPressure` projection, weighted by this session's measured cache-hit rate; expected output averages the last five completed requests once three samples exist, otherwise `estimateOutputTokens`. It is printed with `≈` and two significant digits.
- **Granularity is one model request** — usage only exists after a response completes, so the line does not move while tokens stream.
- **Session scope** is this session's own model requests; subagents keep their own logs and are not included.
- **Tariff:** CNY per million tokens, `[off-peak, peak]`. Peak is Beijing-time weekday 09:00–12:00 and 14:00–18:00; weekends and China public holidays stay off-peak. Off-peak `/` peak: v4-pro cache hit 0.15/0.3, miss 4.5/9, output 13.5/27; v4-flash and others 0.02/0.04, 1/2, 4/8.
- **It adapts to what is installed instead of guessing silently.** A route id resolves to `exact`, `known` (a longer key inside the id) or `family` (the `flash` / `pro` tier keyword); anything else falls back to the default tier and the panel says so in words. A route whose provider is not the tariff's provider (config `provider`, default `deepseek`) is flagged as a route the built-in tariff may not describe. Everything is decided locally: no network, and no reading of other plugins' configuration or storage.
- **Narrow windows compact themselves** below 760 px (`display.autoCompact: false` turns that off). Prices, currency, peak windows, the assumed output length, `mode` (`full` / `compact`), `hideEstimate`, `minSessionCost` and `budget: { turn, session }` are configurable in `cordis.patch.yml`; the built-in holiday table covers 2026.

Install from the plugin market (search **Cost gauge**), from the release tarball (npm publishing is pending), or point **Settings → Plugins → Add plugin** at this directory. No build step and no runtime dependencies. Refresh the page after installing; the host half loads on restart.

Tests run without extra dependencies: `node --test test/*.test.js`.

## License

MIT
