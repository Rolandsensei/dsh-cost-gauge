# Changelog

## 1.2.1 — 2026-12-15

已收录进 awesome-dsh-plugin 精选目录；补两道界面契约守卫。

### 上架

- [awesome-dsh-plugin#22472](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22472) 已合并
  （2026-12-15 00:23），条目 `data/plugins/Rolandsensei__dsh-cost-gauge.yml` 与原文件一字不差。
  [dsh-market](https://github.com/dsh-market/dsh-market) 与目录站即刻可搜到；DSH 自带的 Discover
  format-1 索引只收录有 npm 包的条目，所以还要等 npm 发布（见 `market/SUBMIT.md`）。
- 目录里另有一个同名插件（`wjingshan/dsh-cost-gauge`，悬浮挂件 + 余额报警），功能不重叠，
  按 `owner/repo` 独立索引；**决定不改名**，理由写在 `market/SUBMIT.md`。

### 测试

- 新增 `test/ui-contract.test.js` 三道守卫：中英字典键集合一致；组件在 13 种状态（全量/紧凑/零花费/默认价/异物路由/无路由/超预算/空账本/零命中率/三种倒计时分支…）下请求的每个界面字符串都在字典里，且断言确实请求了足够多的键（防止空跑通过）；每条 `var(--dsw-*)` 都必须带兜底色，除非是三个核心 label token。
- 清理三个未被引用的字典键（`panelHint` / `nextPeak` / `nextValley`）。

## 1.2.0 — 2026-12-15

自适应：价目匹配分级、路由 provider 感知、窄屏自动紧凑。

### 新增

- **价目匹配分级**：`pricing.match` 现在给出 `exact` / `known` / `family` / `default` / `unknown`。命中 `flash` / `pro` 家族关键字或长模型 id 都算已知；认不出的按默认档计费，**并在面板里明确写出来**（"当前模型不在价目表里，费用按默认档估算"），不再假装精确。
- **路由 provider 感知**：折叠 `request/context` 与 `assistant/message` 的 `provider`，当会话路由不是内置价目描述的 provider（默认 `deepseek`）时，面板提示"内置价目可能不适用"。装了别的模型/代理插件也能看出数字可不可信。
- **窄屏自动紧凑**：窗口宽度 < 760px 时自动只显示「本轮 · 会话」（`display.autoCompact: false` 可关）。

### 改进

- `nextSwitch`（距峰谷切换倒计时）从逐分钟扫描 11520 次改为先逐小时再在跨点那一小时内逐分钟细化，约 250 次判断，面板每 30 秒重算不再浪费。
- 投影状态新增 `provider` 字段（可选、缺省为空，旧检查点无需重算，`stateVersion` 保持 3）。

### 测试

- 19 项：新增价目匹配分级、跨 provider 标记、紧凑模式、猜价警告；渲染测试夹具的 hook 计数改为每次渲染重置，保证面板在每条用例里都真的展开。

## 1.1.0 — 2026-12-15

明细面板与预算，账本改为有界结构（`stateVersion` 3，旧缓存会自动重算）。

### 新增

- **点击展开明细面板**：会话累计、请求次数、token 总量；四段 token 条形（未命中输入 / 写缓存 / 缓存命中 / 输出）与缓存命中率；按模型分账；最近 6 次请求（完成时刻、模型、花费，高峰时段带 `峰` 标）；当前时段与距峰谷切换的倒计时。面板用 `react-dom` portal 挂到 `body`，拿不到 `react-dom` 时降级为定位在行上方的同级元素。
- **预算警戒**：`budget: { turn, session }`，超出时对应数字变警示色，面板页脚显示上限与超支项。
- **显示控制**：`mode: full | compact`、`hideEstimate`、`minSessionCost`（低于该花费不显示整行）。
- **按模型分账** 与 **峰/闲时分账**（`session.peakCost` / `session.valleyCost`）。
- **无障碍**：整行可聚焦（`role="button"` + `aria-expanded`），Enter / 空格开合，Esc 关闭并归还焦点，面板 `role="dialog"`。

### 改进

- 预计输出改为**最近 5 次完成请求的平均值**（样本 ≥ 3 时），不再用一个固定常数；面板里能看到样本数与命中率依据。
- 请求明细账本有界：最近 20 次、最多 8 个模型 key（最便宜的折进 `*`）、最近 5 次输出长度——投影状态要按 JSON 落盘，不能无限增长。
- `assistant/message` 的用量读取兼容旧日志（`event.data.usage` 缺失时回落到 `message.usage`）。
- `place()` 在开面板、窗口缩放、滚动时重新定位，面板不会被输入框挤出视口。

### 测试

- 新增 `test/`：13 个用例覆盖计价、峰谷、法定节假日、模型族匹配、写缓存不重复计费、进行中标记、账本上限、估算窗口、状态校验与客户端渲染。`npm test` 即 `node --test test/*.test.js`，无额外依赖。

## 1.0.0 — 2026-12-12

首个版本：输入框下方的 `下次 / 本轮 / 会话` 一行，`costMeter` 投影，峰谷价与可配置价目。
