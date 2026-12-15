---
name: wechat-kb-sync
description: |
  微信公众号文章定时抓取、ima 知识库入库与每日新增信息简报、每篇文章 AI 摘要。
  当用户要求监控/定时同步/批量抓取指定微信公众号文章、把公众号文章存入 ima 知识库、
  按天汇总公众号内容、生成公众号日报/简报、为每篇文章生成 AI 摘要、导出本地 Markdown 文档、把文档转成有声书/MP3 音频并推送到微信时，使用此 skill。
  关键词：公众号、微信文章、定时同步、知识库、简报、日报、AI摘要、逐篇摘要、导出文档、本地Markdown、有声书、TTS、音频、MP3、抓取、入库、ClawBot。
homepage: https://mp.weixin.qq.com/s/N-8Fj2vbiS25-51XWca7ug
metadata:
  security:
    credentials_usage: |
      本 skill 不读取、存储或转发 ima 凭证；所有 ima API 调用通过已安装的 ima-skill
      的 ima_api.cjs 完成，凭证仅由该脚本发往官方域名 ima.qq.com。
      公众号正文仅用于本地生成简报，不发送到第三方服务。
---

# 微信公众号抓取知识库技能（wechat-kb-sync）

把「公众号定时监控 → 文章抓取 → ima 知识库入库 → 每日新增信息简报 → HTML → 微信推送」整条链路封装为可复用流程。

## 前置条件

1. **ima-skill 已安装且凭证已配置**（必须）。检查方式：
   ```
   node "E:/WorkBuddyData/skills/ima-skill/ima_api.cjs" "openapi/wiki/v1/search_knowledge_base" '{"query":"","cursor":"","limit":20}'
   ```
   返回 `code: -100` 表示凭证未配置，需先按 ima-skill 的 `Credential Check` 章节配置 `~/.config/ima/client_id` 与 `~/.config/ima/api_key`。
2. **Node.js >= 18**（本技能脚本只用 Node 内置模块，无 npm 依赖）。
3. **至少一个可用的公众号文章来源**：RSS（RSSHub / wechat2rss / WeRSS 等）、镜像站 JSON 接口、静态档案索引、第三方归档列表（`wechat_list`）、汉风聚合页（`hanfeng_list`）、通用 HTML 列表页、静态 URL 列表，或搜狗微信搜索（易触发验证码，仅作兜底）。

当前 `config/accounts.json` 已预置七个启用账号（前五个属作者「碧树西风」，笔名非独立公众号；该作者四个正号 + 付费兜底桶均已覆盖）：
- 「记忆承载」（微信 `__biz=MzU0MjYwNDU2Mw==`）：`jiyichengzai.com` 静态档案索引，按 `sourceBuckets` 中的 `jiyichengzai` 过滤；该号档案页不含微信原文链接，入库使用档案页 URL。索引每天生成一次，含 2017-12-30 起的全量历史。
- 「记忆承载3」（微信 `__biz=MzU3NDc5Nzc0NQ==`）：同一档案索引，按 `jiyichengzai-3` 过滤；档案页提供微信原文链接，入库时使用原文 URL。
- 「人间罗盘」（微信 `__biz=Mzg4MTg2MzU3Mg==`）：同一档案索引，按 `renjian-luopan` 过滤；付费号，更新频率低（2022-10 至 2026-07 共 85 篇），档案页提供微信原文链接。
- 「西风的罗盘」（微信 `__biz=MzkwMzQ1MzczOQ==`）：同一档案索引，按 `xifeng-luopan` 过滤；付费号，更新频率低（2023-04 至 2026-08 共 53 篇），档案页提供微信原文链接。
- 「碧树西风·付费合辑」：同一档案索引的 `paid` 桶（非独立公众号，是付费标签桶，166 条，其中 149 条同时带四个正号的桶标签）。作为兜底补「仅标 paid、未归入任何号桶」的文章（如 2026-12-04《黎曼猜想都被突破了》）。**必须排在四个正号之后**，靠 URL 去重避免抢占归属。
- 「卢克文工作室」（微信 `__biz=MzIwMzAwMzQxNw==`）：源为第三方归档列表 `wechat_list`（苏生不惑 docsify 博客的 `公众号卢克文工作室历史文章列表.md`，通过 GitHub contents API 取 base64），归档覆盖至 2024-01-20，共 1033 条，其中 99 条广告作者（电商广告、产品推广）已排除；正文需逐篇抓微信原文，必须用微信内置浏览器 UA。
- 「云海观星社」（微信 `__biz=Mzk5MDY3MDM0NA==`）：卢克文工作室启用的新号，原大号休息后在此更新；2025–2026 文章由汉风1918 聚合页 `hanfeng_list` 补齐（`min_date=2025-01-01`，避免与原号归档重复）。

### 当前固化状态（2026-11-27）

- 目标知识库：`相信自己的路的知识库`，ID `ima_kb_o2Eth9GT`，根目录 folder_id 同 ID。
- 已入库：「记忆承载」档案索引全量 2760 篇（其中 58 篇此前已以网易镜像链接入库，本次实际新增 2702 篇）；「记忆承载3」档案索引全量 2725 篇（含 1 篇验证导入与 2724 篇历史补录）；「人间罗盘」85 篇（76 篇为微信原文 URL）；「西风的罗盘」53 篇（44 篇为微信原文 URL）。
- `state/seen.json` 去重记录 5670 条。
- 每日自动化 ID：`5accbf93-367b-4de3-8cd9-68e8b99325ca`，每天 12:00 同步所有启用账号（滚动窗口 7 天，跨天进索引的文章次日补入）。

### 2026-12-04 漏抓修复（重要，必读）

**现象**：每日同步连续多日把碧树西风四号记为 0 篇，`accounts[].status` 全为 ok，无报错。实际 `jiyichengzai.com` 索引里 11-15 至 12-04 有 28 篇未入库。

**根因（三个叠加）**：
1. `fetch_articles.cjs` 的日期过滤是 `day !== targetDate` 严格等于当天，而索引约每天 15:15（北京时间）才生成一版；晚于生成时点发布的文章次日才进索引，次日任务按次日的 `--date` 又只取次日，于是跨天进索引的文章被**永久跳过**。`settings.lookback_days: 7` 此前只被文档提及，代码未使用。
2. 索引文件约 6.1 MB，每个 `archive_index` 账号各下载一次；`fetch_timeout_ms: 20000` 下第 4~5 个账号常报 `This operation was aborted`，导致整号 0 篇且只计入 `failures`。
3. 碧树西风部分付费文只带 `paid` 桶标签、不带任何号桶，四个正号都过滤不到。

**已修**：
- 日期过滤改为滚动窗口：新增 `--since-days N`（默认取 `settings.lookback_days`，即 7 天），窗口内已入库 URL 由 `seen.json` 过滤，不会重复入库；结果新增 `window_days` 与 `window` 字段便于排查。
- 同一轮运行内按 `index_url` 缓存索引 JSON（`archiveIndexCache`），并单次请求失败重试一次，超时下限抬到 60s。
- `config/settings.json` 的 `fetch_timeout_ms` 由 20000 调整为 45000。
- 新增「碧树西风·付费合辑」账号（`paid` 桶兜底）。

**补录结果**：2026-12-04 用 `--date 2026-12-04 --since-days 20` 抓回 28 篇（记忆承载 15 / 记忆承载3 11 / 付费合辑 2），正文全部成功，入库 28 篇、0 失败，`seen.json` 增至 6039 条。补录清单见 `state/candidates_bishuxifeng_backfill_2026-12-04.json`。

## 配置

编辑 `config/accounts.json`：

```json
{
  "accounts": [
    {
      "name": "新智元",
      "enabled": true,
      "source": {
        "type": "rss",
        "url": "https://wechat2rss.example.com/feed/xxxx.xml"
      }
    },
    {
      "name": "待读文章",
      "enabled": true,
      "source": {
        "type": "urls",
        "urls": ["https://mp.weixin.qq.com/s/xxxxxxxx"]
      }
    },
    {
      "name": "镜像站示例",
      "enabled": false,
      "source": {
        "type": "mirror",
        "url": "https://example.com/api/articles?account={{name}}",
        "headers": {},
        "list_path": "articles"
      }
    },
    {
      "name": "HTML 列表示例",
      "enabled": false,
      "source": {
        "type": "html",
        "url": "https://example.com/media/page.html",
        "item_pattern": "<a href=\"(?<url>https://example.com/p/[^\"]+\\.html)[^\"]*\"[^>]*class=\"title\"[^>]*>(?<title>[^<]+)</a>[\\s\\S]{0,600}?<span class=\"time\">(?<date>[^<]+)</span>"
      }
    },
    {
      "name": "静态档案索引示例",
      "enabled": false,
      "source": {
        "type": "archive_index",
        "index_url": "https://example.com/data/articles-index.json",
        "base_url": "https://example.com",
        "source_bucket": "account-slug",
        "include_paid": true
      }
    }
  ]
}
```

编辑 `config/settings.json`：

```json
{
  "knowledge_base_id": "<目标知识库ID>",
  "folder_id": "<目标文件夹ID，根目录填知识库ID>",
  "ima_skill_dir": "E:/WorkBuddyData/skills/ima-skill",
  "state_dir": "state",
  "lookback_days": 7,
  "max_brief_items": 5,
  "max_content_chars": 20000,
  "summary_excerpt_chars": 3000,
  "fetch_timeout_ms": 20000
}
```

> 知识库 ID 获取：调用 `openapi/wiki/v1/search_knowledge_base`（`query: ""` 列出全部）。用户未指定目标知识库时，必须先展示列表让用户选择，不要猜测。

### 来源类型速查

| `source.type` | 关键字段 | 说明 |
| --- | --- | --- |
| `rss` | `url`, `headers` | 解析 RSS / Atom 的 item 或 entry |
| `urls` | `urls[]` | 静态 URL 列表，适合单篇手动入库 |
| `mirror` | `url`, `list_path`, `headers` | JSON 接口；`{{name}}` / `{{query}}` / `{{date}}` 会做 URL 编码替换 |
| `html` | `url`, `item_pattern` | 正则命名捕获组 `url` / `title` / `date`；`url` 支持 `file://` 本地快照 |
| `archive_index` | `index_url`, `base_url`, `source_bucket`, `include_paid` | 静态 JSON 索引，按 `sourceBuckets` 过滤；档案页若有微信原文链接则自动替换入库 URL |
| `wechat_list` | `list_url`, `exclude_authors` | 苏生不惑公众号归档 Markdown（GitHub contents API），微信原文 URL |
| `hanfeng_list` | `base_url`, `pages`, `min_date`, `authors`, `exclude_authors` | 汉风1918 卢克文聚合页，按分页抓取；正文取 `<article.article-content>` 内首个 div；会员专享页无公开正文 |
| `sogou` | `query`, `cookie` | 搜狗微信搜索，极易触发验证码，仅作兜底 |

## 完整工作流

### 步骤 1：抓取当日文章

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/fetch_articles.cjs" \
  --date 2026-11-27 \
  --out "E:/WorkBuddyData/skills/wechat-kb-sync/state/candidates_2026-11-27.json"
```

- 输出为 JSON：`{ date, accounts, articles, failures }`。
- `articles[]` 含 `id / account / title / url / source_url / publish_time / date / date_source / fetch_ok / content`。`url` 是实际入库链接：若来源页提供微信原文，`source_url` 即为原文 URL 且会覆盖 `url`。
- 已成功入库过的 URL 会自动跳过（记录在 `state/seen.json`）；`id` 为 URL 的 SHA-256 前 16 位。
- `--all` 可忽略日期过滤；`--no-detail` 可跳过正文抓取（仅保留标题和链接）。历史全量补录用这两个参数。
- **默认不是只抓当天**：日期过滤为滚动窗口 `[date - (since-days-1), date]`，`--since-days` 缺省取 `settings.lookback_days`（7）。这是为索引延迟留的补偿窗口，跨天进索引的文章不再漏抓；窗口内重复项由 `seen.json` 拦截。窗口与范围写在输出的 `window_days` / `window` 字段。
- `--accounts <path>` 可指向临时账号文件，用于只跑部分账号（例如只测碧树西风四号）；`--since-days 20` 适合一次性补漏。
- **逐篇 AI 摘要需要正文**：后续要生成逐篇摘要时，抓取不要加 `--no-detail`；历史文章需重新抓取正文后才能生成摘要。

### 步骤 2：存入 ima 知识库

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/import_to_ima.cjs" \
  --articles "E:/WorkBuddyData/skills/wechat-kb-sync/state/candidates_2026-11-27.json" \
  --delay 1500
```

- 使用 ima-skill 的 `openapi/wiki/v1/import_urls`，每批最多 10 个 URL。
- 启动时会按 `state/seen.json` 过滤已入库文章，因此可安全重跑同一份候选文件。
- 每批最多重试 3 次；每批成功后立即写断点（`seen.json` 与 `import_results_<date>.json`）。
- 单批失败会记入 `report.failed` 并继续后续批次；连续 5 批失败则提前终止并报告。
- 检查接口 `code=0` 且每个 URL 的 `ret_code=0`。`code=200001` 是频率超限，降低并发或增大 `--delay`（历史补录实测 1500ms 可稳定通过）。
- `--dry-run` 只预览批次，不写入。

### 步骤 3：准备简报模板

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/prepare_brief.cjs" \
  --articles "E:/WorkBuddyData/skills/wechat-kb-sync/state/candidates_2026-11-27.json" \
  --date 2026-11-27 \
  --out "E:/WorkBuddyData/skills/wechat-kb-sync/state/briefs/2026-11-27.json"
```

生成的 JSON 已带上 `past_7_days_titles`（过去 7 天简报的条目标题，用于去重比较）、`items[]`（含原文标题、链接、正文摘录）和 `failures[]`。

### 步骤 4：由你（Agent）完成语义摘要

**直接使用原文 prompt 规则**，编辑步骤 3 生成的 JSON，仅保留 `what_happened / whats_new / why_matters` 三个字段的填写：

> 基于本次采集到的文章，生成一份"新增信息简报"。
> 先合并同一事件的重复报道，再与过去 7 天已保存的简报比较。
> 优先保留新增事实、独立实测、反对意见和重要条件变化。
> 最多推荐 5 条，每条说明：发生了什么、相比此前新增了什么、为什么值得我关注、原文链接。
> 抓取失败或未读到正文的文章单独列出，不根据标题补写摘要。

规则：
- `items` 最多保留 `max_brief_items`（默认 5）条；同一事件的多篇报道合并为一条。
- 与 `past_7_days_titles` 重复且无新增事实的条目删除。
- `failures` 只记录失败原因，**严禁根据标题补写摘要**。
- 正文未抓取成功（`fetch_ok=false` 或 `content` 为空）的文章移入 `failures`。

### 步骤 5：渲染 HTML 并展示

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/render_html.cjs" \
  --brief "E:/WorkBuddyData/skills/wechat-kb-sync/state/briefs/2026-11-27.json" \
  --out "E:/WorkBuddyData/skills/wechat-kb-sync/state/briefs/2026-11-27.html"
```

用 `present_files` 展示生成的 HTML。如需长图，可在浏览器中截图。

### 步骤 6：推送到微信

用户要求推送时，通过微信 ClawBot 渠道把简报正文（或 HTML 文件）发送给用户。对应原文 prompt：「把刚刚生成的简报推送过来。」

### 每篇文章 AI 摘要（逐篇）

与「最多 5 条的精选简报」并行，可为本次采集到的**每一篇**文章生成独立摘要。前提是抓取时保留了正文（不要用 `--no-detail`）。

**A. 生成待摘要任务**

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/prepare_summaries.cjs" \
  --articles "E:/WorkBuddyData/skills/wechat-kb-sync/state/candidates_2026-11-27.json" \
  --date 2026-11-27 \
  --out "E:/WorkBuddyData/skills/wechat-kb-sync/state/summaries/2026-11-27.json"
```

输出 `state/summaries/<date>.json`：`articles[]` 每篇含标题、链接、正文摘录和空的 `summary`；`failures[]` 收录无正文的条目。正文摘录默认 3000 字，可用 `--excerpt-chars` 或 settings 的 `summary_excerpt_chars` 调整。

**B. 由你（Agent）逐篇填写 `summary`**

- 每篇用 2-4 句话概括核心事实与观点，不照抄标题，不推测正文未提及的内容。
- 优先保留新增事实、数据、结论与条件变化；观点性内容注明这是原文作者立场。
- 正文未抓取成功的条目已在 `failures` 中，**严禁根据标题补写摘要**。
- 可分批填写：重跑 A 步骤时带 `--existing <json>` 会保留已写好的 `summary`，不会覆盖。

**C. 渲染 HTML**

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/render_summaries.cjs" \
  --summaries "E:/WorkBuddyData/skills/wechat-kb-sync/state/summaries/2026-11-27.json" \
  --out "E:/WorkBuddyData/skills/wechat-kb-sync/state/summaries/2026-11-27.html"
```

生成 750px 宽 HTML 长图版，用 `present_files` 展示。历史文章可先用 `fetch_articles.cjs --all --out <file>`（**不加** `--no-detail`）重新抓取正文，再执行 A→B→C；建议按账号或日期分批，避免单次上下文过大。

### 导出为本地文档

把档案索引中的文章导出为本地 Markdown（每篇一个 `.md` + 总索引 `README.md`）。历史入库时只保存了 URL，导出会重新抓取档案页正文。

```bash
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/export_local.cjs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --concurrency 4 --delay 200
```

- 默认导出所有启用账号的全部历史文章；`--account "记忆承载,人间罗盘"` 限定账号，`--date 2026-11-27` 限定日期，`--limit 10` 限量试跑。
- 输出结构：`<out-dir>/<公众号>/<年>/<日期>_<标题>_<短哈希>.md`；根目录 `README.md` 扫描磁盘上全部文档生成总索引（单账号重跑不会覆盖其他账号索引）；单账号运行写 `export-report-<账号>.json`，全量运行写 `export-report.json`。
- 已落盘文件会跳过（断点续传），可安全重跑；单篇抓取失败不中断整体，记入报告。
- 若已生成逐篇 AI 摘要，加 `--summaries-dir <dir>` 可把 `summary` 合并进每篇文档的「AI 摘要」段落。
- 前四个账号正文来自档案页而非微信原文；档案页标注了微信原文时，文档元信息中会给出原文链接。
- `wechat_list` 源（卢克文工作室）：用 `scripts/wechat_list.cjs` 解析归档 Markdown（GitHub contents API 返回 base64），逐篇以微信内置浏览器 UA 抓 `rich_media_content` 正文；微信普通浏览器 UA 会返回「环境异常」验证页。纯视频文章无文字正文时降级写入归档简介并标注。可用 `node scripts/wechat_list.cjs --list <url> --out <json> --exclude-authors "电商广告,产品推广"` 单独预览解析结果。
- 导出耗时随篇数增长，建议后台运行。

### 文档转音频（TTS）

把本地 Markdown 文档批量合成为 MP3。依赖 `python -m pip install edge-tts`（微软 Edge 在线语音，中文自然度较好，无需 ffmpeg）；本机已安装。

```bash
# 试跑一篇（先验证音质与速度）
python "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/text_to_audio.py" \
  --docs-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-audio" \
  --account "人间罗盘" --limit 1

# 批量生成（断点续传，已存在的 mp3 自动跳过）
python "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/text_to_audio.py" \
  --docs-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-audio" \
  --voice zh-CN-XiaoxiaoNeural --delay 0.5

# 生成可点击播放的本地 HTML 索引
python "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/build_audio_index.py" \
  --audio-dir "E:/WorkBuddy/Claw/wechat-articles-audio"
```

- 语音可选：`zh-CN-XiaoxiaoNeural`（女声，温和）、`zh-CN-YunyangNeural`（男声，新闻播报）、`zh-CN-YunxiNeural`（男声，轻快）等；`--list-voices` 可列出全部。
- `--account` / `--date` / `--limit` 筛选；`--rate` 调语速（如 `+10%`），`--max-chars` 限制每篇朗读字数用于试听。
- 脚本按句分段合成后拼接为单个 mp3，段间有 `--delay` 间隔以降低限流风险；已落盘文件自动跳过，可安全重跑。
- 实测耗时：单篇 800 字约 1 分钟音频 / 0.9 MB；整篇长文可能十几段，合成超过 10 分钟。全量数千篇不现实，建议按账号/日期分批，或先 `--max-chars 1500` 做短摘要音频。卢克文工作室已用云扬男声生成短样音（非胡子音色）。

**Fish Audio「胡子哥 / 卢克文经典配音」男声（可选）**

用户所说的「胡子」= 卢克文工作室御用配音员胡子哥。Fish Audio 上对应音色是「**卢克文经典配音**」（`reference_id=6c0a9dcba4d64db18fa4f39919ca53ea`，标注「卢克文工作室，经典配音」，557+ 创作者使用）。注意：Fish Audio 上另有同名「胡子」(`89cd...`) 与「胡子哥」(`a5b1...` / `2922...`) 均为其他作者上传、样本是广告词，**不是**卢克文这位，勿混用。

**真人原声样本（2026-11-28 确认）**：用户指定头条视频《2030 登月倒计时，美国为什么急了？》（卢克文工作室，视频 ID `7706518515091538461`）的配音即胡子本人。已从视频提取并保存在 `E:/WorkBuddy/Claw/downloads/`：
- `2030 登月倒计时，美国为什么急了？_胡子原声.m4a`：17分08秒完整 AAC 音轨（HE-AACv2 / 44.1kHz / 立体声 / 52kbps），6.9 MB。
- `2030 登月倒计时，美国为什么急了？_胡子原声_16k.wav`：完整音轨转 16kHz 单声道 PCM，31 MB。
- `胡子音色参考样本_60s.wav`：第 5–65 秒，24kHz 单声道 PCM，2.7 MB，供声音克隆参考。

用途：可作为自有音色克隆的参考音频，或用音频指纹比对验证 Fish Audio 上「卢克文经典配音」音色是否与胡子本人一致（当前网络不可达，尚未验证）。

使用 Fish Audio 需 API Key 与可访问 `api.fish.audio` 的网络；本机当前**两者都不具备**（未配置 Key，代理返回 502、直连超时），因此尚未实际合成，脚本已备好。

```bash
# 1) 配置凭证（二选一）
export FISH_API_KEY="你的Key"        # 或写入 C:/Users/Administrator/.config/fish/api_key

# 2) 先试听一句话
python ".../scripts/text_to_audio_fish.py" --docs-dir "..." --out-dir "..." \
  --text "其实现在的汽车品牌都在讲故事。" --test-out "E:/WorkBuddy/Claw/wechat-articles-audio/fish-test.mp3"

# 3) 批量合成（默认 s2.1-pro-free 免费模型；付费可用 s2.1-pro）
python ".../scripts/text_to_audio_fish.py" \
  --docs-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-audio" \
  --account 人间罗盘 --limit 1
```

`--reference-id` 可换其他 Fish Audio 音色；`--model` 切模型；其余参数与 `text_to_audio.py` 一致。生成后用 `build_audio_index.py` 重建索引。

**腾讯云 TTS + 声音克隆（当前推荐，国内可达）**

`fish.audio` 本机 DNS 被污染且网络层阻断，无法使用。已改用腾讯云：域名 `trtc.tencentcloudapi.com`（声音克隆）与 `tts.tencentcloudapi.com`（合成）国内直连可达，腾讯云 Python SDK 已安装（`tencentcloud-sdk-python 3.1.216`）。

凭证存放：
- `C:/Users/Administrator/.config/tencentcloud/secret_id`（已写入）
- `C:/Users/Administrator/.config/tencentcloud/secret_key`（待用户提供）

脚本 `scripts/text_to_audio_tencent.py`，流程：
```bash
# 1) 用胡子真人 16k 样本克隆音色，返回 VoiceId 并保存到 .config/tencentcloud/huzi_voice_id.txt
python ".../scripts/text_to_audio_tencent.py" --sdk-app-id <TRTC SdkAppId> \
  --clone-audio "E:/WorkBuddy/Claw/downloads/2030 登月倒计时，美国为什么急了？_胡子原声_16k.wav"

# 2) 单句试听（用上一步 VoiceId）
python ".../scripts/text_to_audio_tencent.py" --voice-id <VoiceId> \
  --text "其实现在的汽车品牌都在讲故事。" --test-out "E:/WorkBuddy/Claw/downloads/huzi-tx-test.mp3"

# 3) 批量合成文章（已落盘 mp3 自动跳过）
python ".../scripts/text_to_audio_tencent.py" --voice-id <VoiceId> \
  --docs-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-audio" --account 卢克文工作室 --limit 1
```
**已实测固化（2026-11-28）**：凭证已写入并经签名验证通过；SdkAppId `1600175825`；用 `胡子音色参考样本_60s_16k.wav`（60秒/16kHz/单声道/1.9MB）克隆成功，VoiceId = `huzi_lukewen_7lz5f8ivysjawy47dbio3_02`，已保存到 `C:/Users/Administrator/.config/tencentcloud/huzi_voice_id.txt`。

**关键坑：腾讯云有两套 TTS，克隆音色只能用新版 TRTC 接口**。旧版 `tts.tencentcloudapi.com` / `TextToVoice` 的音色是 1001/1002 整数 ID，传字符串 VoiceId 会被**静默忽略成默认女声**（这正是"生成出来是女声"的根因）。正确接口是 `trtc.tencentcloudapi.com` / `TextToSpeech`（Action=TextToSpeech，Version=2019-07-22）：
- `Text`（上限 2000 字）+ `Voice.VoiceId`（克隆 ID）+ `SdkAppId`（必填）+ `AudioFormat`（Format=mp3, SampleRate=24000）+ `Language=zh`
- `Voice.Speed` 范围 **0.5–3.0**（默认 1.0，旧版是 -2~2，勿混用）；`Voice.Volume` 0–10
- 脚本 `MAX_CHARS_PER_SEGMENT=900`（分割按句合并可能超出设定值，1200 曾触发 2030 字超长报错；900 实测稳定）
- 新版输出码率 128kbps/24kHz，旧版仅 32kbps/16kHz——可用文件大小和码率快速判断音色是否正确生效。

其他要点：
- 参考音频必须 6–180 秒、16k 单声道；原 31MB 完整音轨过大，已另存 60 秒 16k 版 `E:/WorkBuddy/Claw/downloads/胡子音色参考样本_60s_16k.wav`。
- 合成前需在腾讯云控制台开通语音合成 TTS 服务并领资源包/开后付费（`https://console.cloud.tencent.com/tts`、`https://console.cloud.tencent.com/tts/resourcebundle`）。未开通报 `UnsupportedOperation.ServerNotOpen`，无额度报 `UnsupportedOperation.PkgExhausted`；声音克隆接口（TRTC）不受此限制。
- 端到端验证：用胡子音色全文合成《5G将给普通人，带来哪些黄金红利期？》（2551 字，3 段），7分38秒 / 7.3MB / mp3 128kbps，输出在 `E:/WorkBuddy/Claw/wechat-articles-audio/`。此前用旧接口生成的女声版已删除。生成后用 `build_audio_index.py` 重建索引。

**音色选择（2026-11-28 最终结论）**：
- **当前启用：`flow_02_turbo` 模型 + 60 秒参考音频克隆的原音色**。用户对比 `flow_01_ex`（120秒样本）后反馈"不如原版"，已切回。VoiceId 存于 `huzi_voice_id.txt`；`huzi_voice_id_ex.txt` 为未采用的 ex 音色，勿误用。
- 批量合成命令必须带 `--model flow_02_turbo`（音色与模型绑定，跨模型 VoiceId 不存在会报 `voice id not exist`）。
- 对比试听留在 `E:/WorkBuddy/Claw/downloads/huzi-compare-ex.mp3`（未采用）与 `huzi-compare-turbo.mp3`（采用），二者内容哈希不同、规格相同（6.29秒/128kbps/24kHz）。
- 优化脚本 `scripts/optimize_voice_local.py`：封装克隆+对比试听，凭证/音色 ID 仅本地处理，不回显敏感值。
- 切回后全文音频《5G将给普通人，带来哪些黄金红利期？》为 8分01秒 / 7.3MB / 128kbps。
- 批量生成 900+ 篇时用 `--shard-index N --shard-total 8` 拆分并行任务：脚本对过滤后的待生成列表按序号取模分片，文件互不重叠；每个分片写独立日志。断点续跑依赖目标 mp3 已存在且非空，`*.mp3.part` 为未完成临时文件，重跑前可删除。
- 2026-11-28 起按原音色批量生成卢克文工作室文章，曾依次用 8/24/48 分片续跑；命令显式带 `--voice-id huzi_lukewen_7lz5f8ivysjawy47dbio3_02 --model flow_02_turbo --speed 1.0 --volume 5 --delay 0.3`。最终 934 篇文档中 930 篇有可朗读正文并生成音频，4 篇无有效正文（3 篇视频版、1 篇正文仅句点）不生成；总音频目录 931 个 mp3（含此前样音），约 12.7 GB。
- `clean_text` 已修正：若清理后文本不含中文/英文字母/数字，返回空并跳过，避免服务端对纯标点文本返回空音频；亦跳过「会员专享内容，公开页无正文」「原文为视频或无文字正文」等归档占位提示。

### 云海观星社（2025–2026 补齐，2026-11-28）

- 账号身份：卢克文工作室启用的新号（`__biz=Mzk5MDY3MDM0NA==`，主体成都夜狼星河文化传媒有限公司），原大号休息后在此更新。截图中的视频号同名。
- 数据缺口：原卢克文工作室归档（sushengbuhuo）止于 2024-01-20，jiyichengzai 索引也未收录 2025–2026 卢克文文章；汉风1918 `http://hanfeng1918.com/lukewen` 是可用替代源，共 12 页约 655 篇，其中 2025 年 220 篇、2026 年 112 篇。
- 接入方式：`config/accounts.json` 新增账号「云海观星社」，源 `hanfeng_list`（`base_url=http://hanfeng1918.com/lukewen`，`pages=12`，`min_date=2025-01-01`）；解析模块 `scripts/hanfeng_list.cjs` 同时被 `fetch_articles.cjs` 与 `export_local.cjs` 复用。列表标题格式为「署名：标题|日期」，按 `：` 拆分作者与标题；正文取 `<article.article-content>` 内首个 div。
- 内容可用性：332 篇中 81 篇有公开正文（以「卢克文工作室」「卢克文」署名为主），251 篇为汉风会员专享页、公开页无正文（多为「卢克文知识星球」「卢克文青云社」署名），这些文章仍导出元数据并入库，但不生成音频。微信「卢克文工作室文章合集」页会返回环境验证，不能直接抓原文补齐。
- 完整链路命令：
  - 导出：`node scripts/export_local.cjs --account 云海观星社 --out-dir E:/WorkBuddy/Claw/wechat-articles-docs --concurrency 6 --delay 300`
  - 入库：`node scripts/fetch_articles.cjs --all --no-detail --out <候选json>` 后筛出 account=云海观星社，再 `node scripts/import_to_ima.cjs --articles <候选json> --delay 1500`（实测 333 篇含试入库 1 篇，0 失败）
  - 音频：8 路分片跑 `text_to_audio_tencent.py`，参数与卢克文工作室一致（`--model flow_02_turbo`、原 VoiceId），81 篇全部成功、251 篇无正文跳过。
- 当前产物：本地文档 332 篇（`wechat-articles-docs/云海观星社/`），音频 81 个（`wechat-articles-audio/云海观星社/`），总音频索引 1012 个。

### 每日入库文章音频同步到 ima（2026-11-29 新增）

把当日 `candidates_<date>.json` 中 `fetch_ok=true` 且有正文的文章全文合成为 mp3，并作为「录音」（media_type=15）上传回同一知识库。三步链路：

```bash
# 1) 准备 Markdown 文档与音频清单（只为有正文的文章建文档）
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/prepare_daily_audio.cjs" \
  --date 2026-11-28 \
  --candidates "E:/WorkBuddyData/skills/wechat-kb-sync/state/candidates_2026-11-28.json" \
  --manifest "E:/WorkBuddyData/skills/wechat-kb-sync/state/audio_manifest_2026-11-28.json"

# 2) 腾讯云 TTS 合成（SDK 已安装；音色 ID 自动读 ~/.config/tencentcloud/huzi_voice_id.txt）
python "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/text_to_audio_tencent.py" \
  --docs-dir "E:/WorkBuddy/Claw/wechat-articles-docs" \
  --out-dir "E:/WorkBuddy/Claw/wechat-articles-audio" \
  --date 2026-11-28 --model flow_02_turbo --speed 1.0 --volume 5 --delay 0.3

# 3) 上传 mp3 到 ima 知识库（预检→重名检查→create_media→COS→add_knowledge）
node "E:/WorkBuddyData/skills/wechat-kb-sync/scripts/upload_audio_to_ima.cjs" \
  --manifest "E:/WorkBuddyData/skills/wechat-kb-sync/state/audio_manifest_2026-11-28.json" \
  --state "E:/WorkBuddyData/skills/wechat-kb-sync/state/audio_uploaded.json"
```

- 去重：`state/audio_uploaded.json` 按文章 id 记录已上传项；重跑不会重复入库。文件名重名时自动追加时间戳。
- `upload_audio_to_ima.cjs` 的 `kb_id`、`folder_id` 从 `config/settings.json` 读取，不另传凭证；COS 临时凭证仅在当次上传中使用。
- 正文缺失（`fetch_ok=false`）的文章跳过，不生成音频；无正文时不产生空上传。
- 已创建每日自动化 ID `83bb1808-2ec5-4a62-afb4-49860c838997`，每天 19:00 运行（主同步任务 12:00 之后，复用当日 candidates 文件）。

**汉风1918 批量补录**：`import_results_2026-11-28.json` 中另有 332 条 `hanfeng1918.com/baijia/*.html` 链接（卢克文工作室/青云社转载），不经过每日 candidates 流程。用 `scripts/fetch_hanfeng_for_audio.cjs --urls <url数组.json> --limit N --out <candidates.json>` 抓取正文（UTF-8，`article.article-content` 内 `<p>`），再接上面第 2、3 步。会员专享页公开正文为空时，脚本自动回退到 `http://hanfeng1918.com/wp-json/wp/v2/posts/<post_id>`，`content.rendered` 含全文（实测 170790、170355 均取回），此时 `source=rest_api`；仅当两条路径都无正文才记入 failures。2026-11-29 前 10 条全部转音频入库（8 篇来自页面、2 篇来自 REST API），剩余 322 条清单在 `state/_hanfeng_remaining322.json`。

## 定时自动化

公众号没有开放新文章回调接口，收录时间取决于第三方镜像源，因此只能定时轮询。用 automation 工具创建每日任务，prompt 请写完整链路（不包含调度信息）：

当前已创建自动化（ID `5accbf93-367b-4de3-8cd9-68e8b99325ca`），调度为 `FREQ=DAILY;BYHOUR=12;BYMINUTE=0`。prompt 中使用绝对路径，关键点如下：

```
执行 wechat-kb-sync 技能，同步 E:/WorkBuddyData/skills/wechat-kb-sync/config/accounts.json
中所有 enabled=true 的账号当日文章到 ima 知识库；用 state/seen.json 去重；
有新文章时生成不超过 5 条的新增信息简报并渲染 HTML；
有微信 ClawBot 时推送，否则只保存文件；无新增时只报告，不生成空简报。
```

调度写入 `rrule`，不要写进 prompt。12:00 的选择依据（2026-12-04 由 18:00 调整）：档案索引每天约 15:15 才生成一版，12:00 运行拿到的是前一版索引，当天上午发布的文章要等到次日 12:00 才入库，时效约 24 小时；换来的是与用户作息对齐的固定上午汇总。**由于抓取已改为 7 天滚动窗口，跨天进索引的文章不会丢失，只会延后一天入库。** 若需要当天更早入库，可把 rrule 调回 17:00 之后。「卢克文工作室」的归档列表止于 2024-01-20，只做历史文档导出，不会产出当日新增；`fetch_articles.cjs` 已支持该源，遍历全部启用账号时不会报错。

## 常用查询 prompt

- 拉取指定公众号今日文章：`帮我拉取一下 <公众号名> 的今日文章。`
- 汇总今日入库内容：`总结一下今天推送的公众号文章，以公众号：文章的方式罗列出来，并总结每篇文章的大致内容。`
- 单篇手动入库：`帮我把这篇文章存入 ima 知识库中`（随后把 URL 交给 ima-skill 的 `import_urls`）。

## 规则与边界

1. **失败处理**：前置检查或列表抓取失败时停止后续步骤并报告；入库单批失败先重试 3 次，仍失败则记录到 `report.failed` 并继续，连续 5 批失败才终止。所有失败按接口 `msg` 原样报告，不伪造结果。
2. **正文完整性**：不改写、不压缩原文正文用于摘要判断；仅按顺序截断到 `max_content_chars` 以控制上下文。
3. **去重优先**：先按 URL 去重，再按事件语义去重，最后按过去 7 天简报去重。
4. **凭证边界**：本技能不接触 ima 凭证，只调用 ima-skill 的脚本；不把凭证写入日志或状态文件。
5. **来源限制**：搜狗微信搜索容易触发验证码；RSS/镜像源的更新延迟不可控；静态档案索引按日生成，新增文章通常次日才进入索引。这是链路延迟的主要来源。

## 故障排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `code: -100` 未找到凭证 | ima 凭证未配置 | 配置 `~/.config/ima/client_id` 与 `api_key` |
| `import_urls` 返回 `ret_code != 0` | URL 不可达或类型不支持 | 检查 URL；文件型 URL 走 ima-skill 文件上传流程 |
| `code=200001 请求频率超限` | ima 接口限流（约 50 批/分钟） | 重跑同一候选文件（已入库的会自动跳过），并加 `--delay 1500` 或更大 |
| 抓取 0 篇 | 源站未收录 / cookie 失效 / 日期过滤 | 用 `--all` 验证；更新 RSS URL 或搜狗 cookie |
| HTML 为空 | brief JSON 字段缺失 | 检查 `items` 是否至少有一条且字段完整 |
