# 上架到 DSH 插件市场 · Submitting to the DSH plugin market

市场列表来自精选仓库 [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，
`dsh-market` 与 [awesome-dsh-plugin.com](https://awesome-dsh-plugin.com) 都按它收录。上架 = 往那个仓库提一个 PR，**只加一个文件**。

## 1. 提 PR（唯一需要人工的一步）

1. Fork [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。
2. 把本目录的 `Rolandsensei__dsh-cost-gauge.yml` 放到 `data/plugins/Rolandsensei__dsh-cost-gauge.yml`
   （文件名必须是 `<owner>__<repo>.yml`，路径是 `data/plugins/`）。
3. 提 PR，正文用下面的模板。

> ⚠️ 该仓库要求**仓库创建满 1 天**才会合并，所以仓库刚建好时 PR 会被挂住，第二天再提（或提了等）。

### PR 正文模板

```markdown
- [x] I added one file at `data/plugins/Rolandsensei__dsh-cost-gauge.yml`
- [x] My repo's `package.json` declares `dsh.bundle`
- [x] My repo is at least 1 day old
- [x] `category` is `usage`
- [x] Description states what the plugin does
- [x] My repo has the `dsh-plugin` topic

### What it does

Adds a live spend line under the message composer in DeepSeek Harness: the next request's
estimated cost, the current turn's spend, and the session total, priced in CNY with the
DeepSeek peak/off-peak tariff.

Cost is folded from provider-reported token usage in the durable session log, so completed
requests are exact and replay identically after resume or fork. The plugin makes no network
requests and reads no credentials. Granularity is one model request; the session figure covers
that session's own requests only.

Zero runtime dependencies, no build step.
```

## 2. 仓库要求自查

| 要求 | 状态 |
| --- | --- |
| `package.json` 声明 `dsh.bundle` | ✅ `cordis.patch.yml` |
| 仓库话题 `dsh-plugin` | ⬜ 建仓后在仓库首页 About 里加 |
| 仓库满 1 天 | ⬜ 建仓当天不算 |
| `category` 合法 | ✅ `usage` |
| 描述只讲功能 | ✅ 见 yml |
| 截图（可选） | ⬜ 仓库根放 `screenshots.json` 列图片路径即可，不必再提 PR |
| npm 发布（可选） | ⬜ 需 npm 账号；不发布也能从 GitHub 装 |

## 3. 装法（用户侧）

- 市场里搜 **Cost meter** / `dsh-cost-gauge`；
- 或在 DSH 里让 agent 用 `plugin_manager` 的 `install_bundle` 指向
  `git+https://github.com/Rolandsensei/dsh-cost-gauge.git`；
- 或克隆到本地后 **设置 → 插件 → 添加插件** 选目录。