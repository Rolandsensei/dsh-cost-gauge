# 上架记录 · DSH plugin market

## 状态：已上架 ✅

| 项 | 值 |
| --- | --- |
| PR | [awesome-dsh-plugin#22472](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22472) |
| 合并时间 | 2026-12-15 00:23（北京时间） |
| 合并提交 | `1cad143d7c04cb8b6d13e20600c6b372dfb221b9` |
| 上游条目 | `data/plugins/Rolandsensei__dsh-cost-gauge.yml`（blob `7f3e4a31…`，与 `market/Rolandsensei__dsh-cost-gauge.yml` 一字不差） |
| 分类 | `usage` |

市场列表来自精选仓库 [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，
[dsh-market](https://github.com/dsh-market/dsh-market) 与 [awesome-dsh-plugin.com](https://awesome-dsh-plugin.com) 都按它收录。
上架 = 往那个仓库提一个 PR，只加一个文件。

## 收录范围（重要）

| 渠道 | 是否收录本插件 | 说明 |
| --- | --- | --- |
| dsh-market（第三方市场应用）读 `plugins.json` | ✅ | 完整目录，按 `owner/repo` 索引 |
| 目录站 awesome-dsh-plugin.com | ✅ | 同上 |
| DSH 自带「插件 → 发现 → 索引源」format-1 索引 | ⬜ **要等 npm 发布** | 生成器 `scripts/build-index.mjs` 明确跳过「没有 npm 包」的条目 |

## 名字冲突

目录里另有一个同名插件 [wjingshan/dsh-cost-gauge](https://github.com/wjingshan/dsh-cost-gauge)
（2026-08-19 建，悬浮挂件 + 余额显示 + 余额过低闪红报警）。两者功能不重叠：
本插件是输入框下方一行、按会话日志精确计价、**不联网、不读任何凭证**，也没有余额功能。
目录按 `owner/repo` 索引，所以两个独立存在，靠 owner 区分。

**决定：不改名。** 改名的代价是新仓库 + 新条目 + 新 PR + 删除旧条目的 PR，而描述已经能区分；
为了"加一句区分"再提一个 PR 只会给维护者添噪音。

## 以后要改条目怎么办

条目文件就是全部投稿内容，改它需要再提一个 PR：

1. Fork（或用已有的 `Rolandsensei/awesome-dsh-plugin`）。
2. 编辑 `data/plugins/Rolandsensei__dsh-cost-gauge.yml`。
3. 提 PR，正文说明改了什么。

> 截图不用改条目：在仓库根放 `screenshots.json`（列出图片路径）即可，市场会自动读取，以后换图也不必再提 PR。

> 该仓库要求**目标仓库创建满 1 天**才会合并；年龄检查会在 CI 里自动重跑，不需要关掉重开 PR。

## npm（未完成）

登录 npm 后（需要一次真人注册，注册页对共享/机房 IP 有机器人拦截）：

```bash
npm login                       # 或 npm login --auth-type=legacy
npm publish --access public     # 包名 dsh-cost-gauge（发布前确认仍为空）
```

发布完成后：DSH 自带的 Discover 索引就会收录（见上表），另可给包加 npm 徽章。
