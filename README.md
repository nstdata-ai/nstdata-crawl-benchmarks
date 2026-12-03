# Nstdata Crawl — Cloud Remote MCP Benchmarks

> Reproducible benchmarks for **[Nstdata Crawl](https://www.nstdata.io/pricing/crawl)** Cloud Remote MCP (`https://mcp.nstdata.io/crawl`) against **Firecrawl**, **Jina Reader**, and published **Apify / ScrapingBee** references.
>
> **[中文文档 (README_zh.md)](./README_zh.md)** · **[完整中文专项评测报告](./report/BENCHMARK-REPORT-ZH.md)**

![Nstdata Crawl Cloud MCP Benchmark Hero](./report/charts-en/01-hero-kpi-poster.png)

---

## Scope & Methodology

This repository provides a **focused, reproducible Cloud Remote MCP evaluation** across the 6 capabilities that matter most for **AI Agents, RAG pipelines, and LLM ingestion**:

1. **AI-Ready Markdown Cleanliness** (noise removal strictly measured on valid covered pages, excluding empty outputs)
2. **LLM Token Efficiency** (`tiktoken cl100k_base` across the exact same 58-page raw-HTML subset)
3. **End-to-End AI Cost** (live official per-1k page pricing + downstream `$3.00 / 1M` LLM input token cost)
4. **Multi-Level Nested Technical Documentation Crawling** (FastAPI official tutorial modules verified against `sitemap.xml`)
5. **Cold vs. Warm Repeat-Access Cache & Time to First Usable Result (TTFR)**
6. **One-Line Crawl Proxy (`proxy: { country: "US" }`)** on major protected commercial & community sites

> All live comparisons run end-to-end over each vendor's hosted **Cloud Remote MCP** (Streamable HTTP) with cache disabled for cold runs. Published third-party figures for Apify and ScrapingBee are clearly labeled as external references and are not ranked directly against same-batch runs.

---

## Key Results at a Glance

| Dimension | **Nstdata Crawl** | Firecrawl | Jina Reader | Takeaway |
|---|---:|---:|---:|---|
| **Valid-Page Noise Cleanliness** *(100-site set / strict 67-page common subset)* | **81.5% / 80.8%** | 60.4% / 57.3% | 48.3% / 45.7% | **#1** (+21.1pp vs Firecrawl, +33.2pp vs Jina) |
| **URL / Image Markup Boilerplate** *(common 67 pages)* | **24.4%** | 44.7% | *links stripped* | **75.6% pure readable text density** |
| **Token Savings Rate** *(strict same 58 pages, `cl100k_base`)* | **97.2%** *(2,579 tok/pg)* | 91.7% *(7,560 tok/pg)* | 96.6% *(3,077 tok/pg)* | **65.9% fewer LLM tokens** than Firecrawl (**~49 vs ~16 pages** in 128K context) |
| **AI End-to-End Cost / 1k Valid Pages** *(scrape + `$3/1M` LLM input)* | **$8.99** *(Starter)*<br>**$9.24** *(Pay-Per-Use)* | $23.74 *(Standard)*<br>$26.78 *(Hobby)* | $9.37 *(single-page only)* | **62.1%–65.5% lower total AI bill** than Firecrawl; failed requests free |
| **Code Block Retention** *(valid pages / common 67)* | **1.44 / 1.61** | 1.46 / 1.90 | **0.05 / 0.06** | **26.8× more code blocks** preserved than Jina |
| **Nested Docs Whole-Site Crawl** *(FastAPI Security 5p + Dependencies 6p)* | **100% (11/11)** · 0 dup<br>up to **44.7 p/min** | 81.8% (9/11, missed roots)<br>22.8 p/min | **Unsupported** | **100% coverage & 1.96× throughput** on Dependencies |
| **Warm Repeat Cache** *(10-site P50)* | **0.92s API** / **1.90s TTFR** | 1.83s | 1.13s | **-83.9% Scrape API latency** on repeat access |
| **One-Line Crawl Proxy** *(Akamai / AWS WAF / PerimeterX / Reddit)* | **All passed + Exclusive Reddit** | Failed Reddit | Blocked on Reddit & Udemy | **5.6× faster on Zillow**, **4.5× faster on Amazon**, unlocks Walmart |

---

## Visual Highlights

### 1. Token Compression & Context Density (`tiktoken cl100k_base`, Same 58 Pages)
![Token Savings Chart](./report/charts-en/02-token-savings-chart.png)

### 2. True AI End-to-End Cost (Official Live Pricing + Downstream LLM Tokens)
![AI End-to-End TCO Chart](./report/charts-en/03-ai-tco-stacked-cost.png)

### 3. 6-Dimension Capability Radar & Quality Breakdown
![6-Dimension Radar Chart](./report/charts-en/04-cleanliness-and-codeblocks.png)

### 4. Multi-Level Nested Technical Docs Crawl (FastAPI Official Sitemap Verification)
![Nested Site Crawl Chart](./report/charts-en/05-nested-site-crawl-chart.png)

### 5. Real-World Before & After Markdown Output (HSBC & California State Bar)
![HSBC and CalBar Output Comparison](./report/charts-en/06-before-after-hsbc-calbar.png)

### 6. Cross-Industry Cleanliness & F1 Heatmap (18 Sites Across 7 Industries)
![Cross-Industry Heatmap](./report/charts-en/07-cross-industry-heatmap.png)

### 7. One-Line Crawl Proxy Showcase (Zillow, Amazon, Walmart, BestBuy, IKEA & Reddit)
![Crawl Proxy Highlights](./report/charts-en/09-proxy-antibot-highlights.png)

---

## Quick Start: Reproduce Every Experiment Yourself

### Prerequisites
- Node.js `>= 22`
- An **[Nstdata API Token](https://www.nstdata.io/pricing/crawl)** (`NSTDATA_API_TOKEN`)
- Optional: `FIRECRAWL_API_KEY` for live side-by-side Firecrawl runs (Jina Reader works keyless at ~20 RPM)

```bash
git clone https://github.com/nstdata-ai/nstdata-crawl-benchmarks.git
cd nstdata-crawl-benchmarks
npm install

cp .env.example .env
# Edit .env and paste your own API keys (never commit .env!)
```

### Run Any Benchmark Script

| Command | Script | What It Reproduces |
|---|---|---|
| `npm run bench:markdown` | [`scripts/01-clean-markdown-and-tokens.mjs`](./scripts/01-clean-markdown-and-tokens.mjs) | Side-by-side HSBC, CalBar, Amex, Oregon Public Law, Aptible & Raspberry Pi Markdown cleanliness + `tiktoken` token counts (saves raw `.md` files under `runs/clean-markdown/`) |
| `npm run bench:site-crawl` | [`scripts/02-nested-docs-site-crawl.mjs`](./scripts/02-nested-docs-site-crawl.mjs) | FastAPI `security` (5 pages) + `dependencies` (6 pages) whole-site nested crawl verified against official `sitemap.xml` |
| `npm run bench:proxy` | [`scripts/03-crawl-proxy-speed-and-reddit.mjs`](./scripts/03-crawl-proxy-speed-and-reddit.mjs) | One-line `proxy: { country: "US" }` showcase on Reddit `r/MachineLearning`, Zillow, Walmart, Amazon US, BestBuy & IKEA |
| `npm run bench:cache` | [`scripts/04-warm-cache-ttfr.mjs`](./scripts/04-warm-cache-ttfr.mjs) | Cold vs. Warm repeat-access latency & Time to First Usable Result (TTFR) across 6 representative websites |

---

## Connect to Nstdata Cloud Remote MCP in 5 Lines

Add Nstdata Crawl directly to Claude Desktop, Cursor, Antigravity, or any MCP client:

```json
{
  "mcpServers": {
    "nstdata-crawl": {
      "url": "https://mcp.nstdata.io/crawl",
      "headers": {
        "X-API-Key": "YOUR_NSTDATA_API_TOKEN"
      }
    }
  }
}
```

Need residential exit routing on protected sites? Pass one option:

```json
{
  "url": "https://www.walmart.com/browse/electronics/laptops/3944_3951_1089430",
  "formats": ["markdown"],
  "mode": "sync",
  "options": {
    "onlyMainContent": true,
    "proxy": { "country": "US" }
  }
}
```

---

## Repository Structure

```text
├── datasets/
│   ├── clean-markdown-showcase.json   # 6 cross-industry ground-truth URLs (from firecrawl/scrape-content-dataset-v1)
│   ├── nested-docs-fastapi.json       # FastAPI Security (5p) & Dependencies (6p) sitemap manifests
│   ├── proxy-showcase.json            # 6 major protected e-commerce/real-estate/community sites
│   └── warm-cache-showcase.json       # 6 representative sites for cold vs. warm cache & TTFR
├── report/
│   ├── BENCHMARK-REPORT-ZH.md         # Full audited Chinese benchmark report with formulas & cost breakdown
│   ├── charts-en/                     # 8 English 2x Retina benchmark visuals (used in README.md)
│   └── charts/                        # 8 Chinese 2x Retina benchmark visuals (used in README_zh.md)
├── scripts/
│   ├── 01-clean-markdown-and-tokens.mjs
│   ├── 02-nested-docs-site-crawl.mjs
│   ├── 03-crawl-proxy-speed-and-reddit.mjs
│   └── 04-warm-cache-ttfr.mjs
├── src/
│   ├── mcp-client.js                  # Streamable HTTP Cloud MCP client (Nstdata / Firecrawl / Jina)
│   ├── mcp-scoring.js                 # Open scoring formulas (Recall, valid-page Cleanliness, F1)
│   └── markdown-tokens.js             # Official tiktoken (cl100k_base) token counter
├── .env.example
└── LICENSE (MIT)
```

---

## License

MIT © Nstdata. Evaluation datasets derived from `firecrawl/scrape-content-dataset-v1` and public official documentation sitemaps remain under their respective licenses.
