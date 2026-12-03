# Nstdata Crawl — 云端 Remote MCP 专项评测与可复现套件

> **[Nstdata Crawl](https://www.nstdata.io/pricing/crawl)** 云端托管 Remote MCP（`https://mcp.nstdata.io/crawl`）专项对比评测，覆盖 **Firecrawl**、**Jina Reader** 及 **Apify / ScrapingBee** 公开基准引用。
>
> **[English README](./README.md)** · **[阅读完整中文专项评测报告](./report/BENCHMARK-REPORT-ZH.md)**

![Nstdata Crawl Cloud MCP Benchmark 核心指标海报](./report/charts/01-hero-kpi-poster.png)

---

## 评测亮点速览

- **有效页去噪干净度第一**：全有效页 **81.5%**、三家严格同批 67 页交集 **80.8%**（Firecrawl 60.4% / 57.3%，Jina 48.3% / 45.7%）；URL/图片冗余标记仅占 **24.4%**（Firecrawl 高达 **44.7%**）。
- **大模型 Token 节省率第一**：严格同批 58 页（`tiktoken cl100k_base`），原始 HTML 均值 90,703 tokens，Nstdata 仅输出 **2,579 tokens/页（省 97.2%，比 Firecrawl 省 65.9%）**，128K 上下文装页密度达 Firecrawl 的 **3 倍**。
- **AI 端到端总成本直降 62%–65%**：零月费按量 $1.20/千页且失败免费（Starter $1.00/千页）；叠加主流大模型输入 Token 费（$3/1M），每千有效页端到端仅 **$8.99（Starter）– $9.24（按量）**，远低于 Firecrawl Standard（$23.74）与 Hobby（$26.78）。
- **多级嵌套技术文档整站 100% 覆盖**：FastAPI 官方教程 `security`（5 页）与 `dependencies`（6 页）两大模块均实现 **100% 覆盖（11/11）、0 重复**，吞吐最高 **44.7 页/分（Firecrawl 1.96×）**；Jina 与 ScrapingBee 均不支持原生整站爬取。
- **重复热访问亚秒级响应**：10 站冷热实测中，重复访问 Scrape API 中位耗时从 **5.73s 降至 0.92s（-83.9%）**，首个可用结果 TTFR 中位降至 **1.90s（-72.6%）**。
- **一行参数启用 Crawl Proxy**：在 Akamai / AWS WAF / PerimeterX / Reddit 代表性高防站点全数抓通，**三家独家打通 Reddit（`r/MachineLearning`）**，开启 `proxy: { country: "US" }` 后 Zillow 提速 **5.6×**、Amazon 提速 **4.5×**、Walmart 直接解锁。

---

## 快速本地复现

```bash
git clone https://github.com/nstdata-ai/nstdata-crawl-benchmarks.git
cd nstdata-crawl-benchmarks
npm install

cp .env.example .env
# 在 .env 中填入自己的 NSTDATA_API_TOKEN（以及可选的 FIRECRAWL_API_KEY）
```

### 一键运行 4 组独立优势复现实验

| 命令 | 脚本 | 复现内容 |
|---|---|---|
| `npm run bench:markdown` | [`scripts/01-clean-markdown-and-tokens.mjs`](./scripts/01-clean-markdown-and-tokens.mjs) | HSBC / CalBar / Amex / OregonLaw / Aptible / Raspberry Pi 极净 Markdown 与 `tiktoken` Token 对比（自动落盘三家原始 `.md`） |
| `npm run bench:site-crawl` | [`scripts/02-nested-docs-site-crawl.mjs`](./scripts/02-nested-docs-site-crawl.mjs) | FastAPI `security`（5 页）+ `dependencies`（6 页）多级嵌套文档整站爬取（按官方 `sitemap.xml` 验收） |
| `npm run bench:proxy` | [`scripts/03-crawl-proxy-speed-and-reddit.mjs`](./scripts/03-crawl-proxy-speed-and-reddit.mjs) | 一行 `proxy: { country: "US" }` 实测 Reddit / Zillow / Walmart / Amazon / BestBuy / IKEA 提速与精炼对比 |
| `npm run bench:cache` | [`scripts/04-warm-cache-ttfr.mjs`](./scripts/04-warm-cache-ttfr.mjs) | 6 个代表性网站冷访问 vs 重复热缓存与首个可用结果（TTFR）提速演示 |

详细评测数据表、8 张高清可视化图表、100/67/58 样本对应关系、公开评分公式与成本分母推导请见完整报告：👉 **[report/BENCHMARK-REPORT-ZH.md](./report/BENCHMARK-REPORT-ZH.md)**
