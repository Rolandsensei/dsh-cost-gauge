# dsh-cost-gauge · 花费额度计

[![npm](https://img.shields.io/npm/v/dsh-cost-gauge)](https://www.npmjs.com/package/dsh-cost-gauge)
[![license](https://img.shields.io/github/license/Rolandsensei/dsh-cost-gauge)](https://github.com/Rolandsensei/dsh-cost-gauge/blob/main/LICENSE)

> 包名与仓库名是 **dsh-cost-gauge**，插件显示名是「花费额度计」（Cost gauge）。

给 DeepSeek Harness 的输入框加一行实时花费：**下次**请求预计要花多少、**本轮**已经花了多少、**本会话**累计花了多少，按人民币和 DeepSeek 峰谷价计。

```
下次 ≈¥0.046 · 本轮 ¥0.0132+ · 会话 ¥0.2134
```

> 位置：消息输入框卡片正下方那一行，紧挨在上下文占用环的右边。末尾的 `+` 表示还有一次请求正在飞、尚未计费。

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
- **预测会自我校准**：提示词单价按本会话实测的缓存命中率加权；预计输出在本会话有 3 次以上请求后用**实测平均输出**，否则用 `estimateOutputTokens`（默认 1200）。
- **粒度是一次模型请求**：用量由 provider 在请求完成后上报，流式输出期间这一行不会变——这不是插件偷懒，是数据源的上限。
- **悬停**（`cursor: help`）看明细：下次请求预计、本会话已花、本轮已花、上次请求、请求次数、会话 token（输入 / 缓存 / 输出）、估算用的缓存命中率、进行中提示、当前时段。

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

## 安装

1. **插件市场**（[dsh-market](https://github.com/dsh-market/dsh-market) / DSH 自带「插件 → 发现」）：搜索 **Cost gauge**（或 `dsh-cost-gauge`），一键安装。
2. **npm**：`dsh-cost-gauge`（预构建，不需要 `allowBuilds` 授权）。
3. **预构建包**：直接装 [v1.0.0 Release](https://github.com/Rolandsensei/dsh-cost-gauge/releases/latest/download/dsh-cost-gauge.tgz) 里的 `dsh-cost-gauge.tgz`。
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
```

模型按子串匹配（最长命中优先）：`deepseek-v4.1-flash-1017`、`deepseek-v4.1-pro-20261201` 这类带版本后缀的路由 id 会按 `flash` / `pro` 归到对应档，不会掉进默认档。取不到当前路由模型时「下次」显示 `—`，而不是猜一个最便宜的档。

## 已知限制

- 用量只来自 provider 上报，**流式期间没有中间数字**。
- 「会话」不含子代理与 workflow 子 agent 的花费。
- 内置价目是 DeepSeek 官方公开价，**官方调价后需要更新**（或用 `config.models` 覆盖）。
- 法定节假日表只覆盖 2026 年，之后需要补 `config.holidays`。
- 这是**参考值**，不是账单：实际扣费以 DeepSeek 控制台为准。

## 实现

- Host 半（`index.js`）：在 `ctx.sessionProjections` 上注册 `costMeter` 投影，纯函数折叠日志，`stateVersion: 2`，`wire.summary: false`（不进会话列表摘要）。
- Client 半（`client.js`）：在 `conversation.composer.dock` 插槽注册一行，通过 `useProjection('costMeter')` 与 `useProjection('contextPressure')` 读值，样式只用主题 token，文案走 `ctx.locale`。
- 零运行时依赖，不 import 任何 `@deepseek-ai/*` 包。

---

## English

A live spend line for the DeepSeek Harness composer: what the **next** request is likely to cost, what the **current turn** has spent, and the **session** total, priced in CNY with DeepSeek's peak/off-peak (峰谷) tariff.

```
Next ≈¥0.046 · Turn ¥0.0132+ · Session ¥0.2134
```

It sits right under the composer card, beside the context-occupancy ring; a trailing `+` means a request is in flight and not billed yet.

- **Spent is exact.** A `costMeter` session projection folds only durable events (`turn/start`, `step/start`, `step/end`, `request/context`, `assistant/message`) and prices each request from provider-reported token usage at the tariff in force when that request completed. Integer 1e-8-CNY units, replayable across resume, fork and cold restore.
- **The estimate is an estimate.** Prompt tokens come from the kernel's `contextPressure` projection, weighted by this session's measured cache-hit rate; expected output uses the observed average once three requests exist, otherwise `estimateOutputTokens`. It is printed with `≈` and two significant digits.
- **Granularity is one model request** — usage only exists after a response completes, so the line does not move while tokens stream.
- **Session scope** is this session's own model requests; subagents keep their own logs and are not included.
- **Tariff:** CNY per million tokens, `[off-peak, peak]`. Peak is Beijing-time weekday 09:00–12:00 and 14:00–18:00; weekends and China public holidays stay off-peak. Off-peak `/` peak: v4-pro cache hit 0.15/0.3, miss 4.5/9, output 13.5/27; v4-flash and others 0.02/0.04, 1/2, 4/8. Route ids with build or point suffixes (`deepseek-v4.1-flash-1017`, `deepseek-v4.1-pro-…`) resolve by their `flash` / `pro` family keyword, longest match first. Prices, currency, peak windows and the assumed output length are configurable in `cordis.patch.yml`; the built-in holiday table covers 2026.

Install from the plugin market (search **Cost gauge**), from npm (`dsh-cost-gauge`), from the release tarball, or point **Settings → Plugins → Add plugin** at this directory. No build step and no runtime dependencies. Refresh the page after installing.

## License

MIT