#!/usr/bin/env node
// Whole-site nested documentation Crawl benchmark via Cloud Remote MCP (Feishu Table 3).
// Compares Nstdata vs Firecrawl live via Cloud MCP, cites Apify public site-crawl benchmark,
// and explicitly records Jina Reader & ScrapingBee as NOT supporting native whole-site crawl.
//
// Usage:
//   node scripts/mcp-site-crawl-bench.mjs --sites fastapi-security,fastapi-dependencies --out runs/site-crawl-fastapi
//   node scripts/mcp-site-crawl-bench.mjs --sites fastapi-security,fastapi-dependencies --out runs/site-crawl-fastapi

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { MCP_PROVIDERS, mcpRpcCall } from '../src/mcp-client.js';
import { inspectMarkdownStructure } from '../src/mcp-scoring.js';
import { withMarkdownTokenizer } from '../src/markdown-tokens.js';

async function loadDotEnv(path = resolve('.env')) {
  if (!existsSync(path)) return;
  const text = await readFile(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

await loadDotEnv();

const argv = process.argv.slice(2);
const argVal = (flag, fallback = null) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const today = new Date().toISOString().slice(0, 10);
const manifestPath = resolve(argVal('--manifest', 'datasets/nested-docs-fastapi.json'));
const outDir = resolve(argVal('--out', `runs/site-crawl-${today}`));
const selectedSiteIds = argVal('--sites', 'fastapi-security,fastapi-dependencies').split(',').map(s => s.trim()).filter(Boolean);
const selectedProviders = argVal('--providers', 'nstdata,firecrawl').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const maxWaitSec = Number(argVal('--max-wait-sec', '300'));
const onlyMainContent = argVal('--only-main-content', 'false') === 'true';
const maxPagesOverride = argVal('--max-pages', null) ? Number(argVal('--max-pages')) : null;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function normalizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw);
    u.hash = '';
    u.search = '';
    let pathname = u.pathname.replace(/\/+$/, '');
    pathname = pathname.replace(/\/index\.html?$/i, '').replace(/\.html?$/i, '');
    return `${u.origin.toLowerCase()}${pathname}`;
  } catch {
    return raw.trim().replace(/\/+$/, '').toLowerCase();
  }
}

function extractMcpPayload(call) {
  const resObj = call?.rpc?.result;
  if (!resObj) return { isError: true, payload: null, text: call?.error || '' };
  const text = Array.isArray(resObj.content)
    ? resObj.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n')
    : '';
  let payload = resObj.structuredContent || null;
  if (!payload && text) {
    try { payload = JSON.parse(text); } catch {}
  }
  return { isError: Boolean(resObj.isError), payload, text };
}

async function runNstdataSiteCrawl(site, maxPages) {
  const apiKey = process.env.NSTDATA_API_TOKEN || '';
  if (!apiKey) throw new Error('Missing NSTDATA_API_TOKEN in .env');
  const endpoint = process.env.NSTDATA_MCP_URL || MCP_PROVIDERS.nstdata.defaultUrl;
  const headers = { 'X-API-Key': apiKey };

  const t0 = performance.now();
  const startCall = await mcpRpcCall({
    endpoint,
    headers,
    method: 'tools/call',
    params: {
      name: 'nstdata_crawl_start',
      arguments: {
        url: site.seedUrl,
        formats: ['markdown'],
        maxPages,
        maxDepth: site.maxDepth,
        includeUrls: site.nstdataIncludeUrls,
        options: { onlyMainContent },
      },
    },
    timeoutMs: 60000,
  });

  const started = extractMcpPayload(startCall);
  const crawlId = started.payload?.id || started.payload?.crawlId || null;
  if (!startCall.ok || started.isError || !crawlId) {
    return {
      provider: 'nstdata', siteId: site.id, ok: false, crawlId,
      error: started.payload?.errorMessage || started.text || startCall.error || 'Failed to start crawl',
      crawlCompletedMs: performance.now() - t0, totalMs: performance.now() - t0,
      pages: [],
    };
  }
  console.log(`  [nstdata] started crawlId=${crawlId}, polling...`);

  // Poll nstdata_crawl_status until terminal
  let status = 'processing';
  let statusPayload = null;
  const deadline = t0 + maxWaitSec * 1000;
  while (performance.now() < deadline) {
    await sleep(2500);
    const stCall = await mcpRpcCall({
      endpoint,
      headers,
      method: 'tools/call',
      params: { name: 'nstdata_crawl_status', arguments: { crawlId } },
      timeoutMs: 30000,
    });
    const st = extractMcpPayload(stCall);
    statusPayload = st.payload;
    status = statusPayload?.status || status;
    if (['completed', 'failed', 'expired'].includes(status)) break;
  }
  const crawlCompletedMs = performance.now() - t0;
  console.log(`  [nstdata] status=${status} in ${(crawlCompletedMs / 1000).toFixed(1)}s, paginating pages...`);

  // Paginate nstdata_crawl_pages
  const rawPages = [];
  let cursor = undefined;
  let limit = 10;
  const seenCursors = new Set();
  for (let round = 0; round < 100; round++) {
    const args = { crawlId, limit };
    if (cursor) args.afterCursor = cursor;
    const pgCall = await mcpRpcCall({
      endpoint,
      headers,
      method: 'tools/call',
      params: { name: 'nstdata_crawl_pages', arguments: args },
      timeoutMs: 30000,
    });
    const pg = extractMcpPayload(pgCall);
    const errText = pg.text || '';
    if ((!pgCall.ok || pg.isError) && /OUTPUT_LIMIT/i.test(errText) && limit > 1) {
      limit = Math.max(1, Math.floor(limit / 2));
      continue;
    }
    if (!pgCall.ok || !pg.payload) break;
    const rows = Array.isArray(pg.payload.data) ? pg.payload.data : [];
    rawPages.push(...rows);
    const nextCursor = pg.payload.nextCursor;
    if (!nextCursor || seenCursors.has(nextCursor)) break;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  // Resolve markdownRef chunks for each page so we verify actual content & tokens
  const pages = [];
  for (const row of rawPages) {
    const url = row.url || row.data?.metadata?.sourceURL || row.data?.metadata?.url || '';
    let markdown = row.data?.markdown || '';
    const ref = row.data?.markdownRef;
    if (!markdown && ref) {
      let offset = 0;
      const chunks = [];
      for (let reads = 0; reads < 25; reads++) {
        const rdCall = await mcpRpcCall({
          endpoint,
          headers,
          method: 'tools/call',
          params: { name: 'nstdata_crawl_read_result', arguments: { ref, format: 'markdown', offset, length: 4000 } },
          timeoutMs: 30000,
        });
        const rd = extractMcpPayload(rdCall);
        if (!rdCall.ok || !rd.payload) break;
        if (typeof rd.payload.text === 'string') chunks.push(rd.payload.text);
        if (typeof rd.payload.nextOffset === 'number' && rd.payload.nextOffset > offset) {
          offset = rd.payload.nextOffset;
        } else break;
      }
      markdown = chunks.join('');
    }
    pages.push({
      url,
      status: row.status || 'completed',
      statusCode: row.data?.metadata?.statusCode ?? null,
      markdown,
    });
  }

  const totalMs = performance.now() - t0;
  return {
    provider: 'nstdata',
    siteId: site.id,
    ok: status === 'completed',
    status,
    crawlId,
    creditsUsed: statusPayload?.creditsUsed ?? pages.length,
    crawlCompletedMs,
    totalMs,
    pages,
    error: status === 'completed' ? null : `Terminal status: ${status}`,
  };
}

async function runFirecrawlSiteCrawl(site, maxPages) {
  const apiKey = process.env.FIRECRAWL_API_KEY || '';
  if (!apiKey) throw new Error('Missing FIRECRAWL_API_KEY in .env');
  const endpoint = process.env.FIRECRAWL_MCP_URL || MCP_PROVIDERS.firecrawl.defaultUrl;
  const headers = { Authorization: `Bearer ${apiKey}` };

  const t0 = performance.now();
  const startCall = await mcpRpcCall({
    endpoint,
    headers,
    method: 'tools/call',
    params: {
      name: 'firecrawl_crawl',
      arguments: {
        url: site.seedUrl,
        limit: maxPages,
        maxDiscoveryDepth: site.maxDepth,
        includePaths: site.firecrawlIncludePaths,
        scrapeOptions: { formats: ['markdown'], onlyMainContent },
      },
    },
    timeoutMs: 60000,
  });

  const started = extractMcpPayload(startCall);
  let crawlId = started.payload?.id || started.payload?.jobId || null;
  if (!crawlId && started.text) {
    const m = started.text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (m) crawlId = m[0];
  }
  if (!startCall.ok || started.isError || !crawlId) {
    return {
      provider: 'firecrawl', siteId: site.id, ok: false, crawlId,
      error: started.text || startCall.error || 'Failed to start Firecrawl crawl',
      crawlCompletedMs: performance.now() - t0, totalMs: performance.now() - t0,
      pages: [],
    };
  }
  console.log(`  [firecrawl] started crawlId=${crawlId}, polling via MCP...`);

  // Poll firecrawl_check_crawl_status via MCP until terminal
  let status = 'scraping';
  let lastPayload = null;
  const deadline = t0 + maxWaitSec * 1000;
  while (performance.now() < deadline) {
    await sleep(3000);
    const stCall = await mcpRpcCall({
      endpoint,
      headers,
      method: 'tools/call',
      params: { name: 'firecrawl_check_crawl_status', arguments: { id: crawlId } },
      timeoutMs: 30000,
    });
    const st = extractMcpPayload(stCall);
    lastPayload = st.payload;
    if (st.payload?.status) {
      status = st.payload.status;
    } else if (/status["']?\s*[:=]\s*["']?completed/i.test(st.text) || /"completed"/i.test(st.text)) {
      status = 'completed';
    } else if (/failed|cancelled/i.test(st.text)) {
      status = 'failed';
    }
    if (['completed', 'failed', 'cancelled'].includes(status)) break;
  }
  const crawlCompletedMs = performance.now() - t0;
  console.log(`  [firecrawl] status=${status} in ${(crawlCompletedMs / 1000).toFixed(1)}s, collecting full pages...`);

  // Collect complete page list via Firecrawl status pagination (handles MCP inline truncation cleanly)
  const pages = [];
  let creditsUsed = lastPayload?.creditsUsed ?? null;
  if (Array.isArray(lastPayload?.data) && lastPayload.data.length > 0 && !lastPayload.next) {
    for (const item of lastPayload.data) {
      pages.push({
        url: item.metadata?.sourceURL || item.metadata?.url || item.url || '',
        status: 'completed',
        statusCode: item.metadata?.statusCode ?? 200,
        markdown: item.markdown || '',
      });
    }
  } else {
    let nextUrl = `https://api.firecrawl.dev/v2/crawl/${encodeURIComponent(crawlId)}`;
    const seen = new Set();
    while (nextUrl && !seen.has(nextUrl)) {
      seen.add(nextUrl);
      const res = await fetch(nextUrl, { headers, signal: AbortSignal.timeout(30000) });
      if (!res.ok) break;
      const body = await res.json();
      if (typeof body.creditsUsed === 'number') creditsUsed = body.creditsUsed;
      if (Array.isArray(body.data)) {
        for (const item of body.data) {
          pages.push({
            url: item.metadata?.sourceURL || item.metadata?.url || item.url || '',
            status: 'completed',
            statusCode: item.metadata?.statusCode ?? 200,
            markdown: item.markdown || '',
          });
        }
      }
      nextUrl = body.next || null;
    }
  }

  const totalMs = performance.now() - t0;
  return {
    provider: 'firecrawl',
    siteId: site.id,
    ok: status === 'completed',
    status,
    crawlId,
    creditsUsed: creditsUsed ?? pages.length,
    crawlCompletedMs,
    totalMs,
    pages,
    error: status === 'completed' ? null : `Terminal status: ${status}`,
  };
}

function evaluateSiteCrawl(site, run, tokenCounter) {
  const expectedNormMap = new Map();
  for (const u of site.expectedUrls) expectedNormMap.set(normalizeUrl(u), u);

  const seenAll = new Set();
  const validManifestHits = new Set();
  const extraValidUrls = new Set();
  let duplicates = 0;
  let totalTokens = 0;
  let sumParagraphs = 0, sumTables = 0, sumCodeBlocks = 0, sumHeadings = 0;
  let validCount = 0;

  for (const page of run.pages) {
    const norm = normalizeUrl(page.url);
    if (!norm) continue;
    if (seenAll.has(norm)) {
      duplicates++;
      continue;
    }
    seenAll.add(norm);

    const md = page.markdown || '';
    const isValidContent = md.trim().length >= 100;
    if (isValidContent) {
      validCount++;
      totalTokens += tokenCounter(md);
      const st = inspectMarkdownStructure(md);
      sumParagraphs += st.paragraphs;
      sumTables += st.tableRows;
      sumCodeBlocks += st.codeBlocks;
      sumHeadings += st.headings;
      if (expectedNormMap.has(norm)) validManifestHits.add(norm);
      else extraValidUrls.add(page.url);
    }
  }

  const missingUrls = [];
  for (const [norm, orig] of expectedNormMap) {
    if (!validManifestHits.has(norm)) missingUrls.push(orig);
  }

  const expectedCount = expectedNormMap.size;
  const coverageRate = expectedCount > 0 ? validManifestHits.size / expectedCount : 0;
  const crawlMinutes = run.crawlCompletedMs / 60000;
  const totalMinutes = run.totalMs / 60000;
  const effectiveThroughputPerMin = crawlMinutes > 0 ? validManifestHits.size / crawlMinutes : 0;

  return {
    provider: run.provider,
    providerName: MCP_PROVIDERS[run.provider]?.name || run.provider,
    siteId: site.id,
    siteName: site.name,
    ok: run.ok,
    crawlId: run.crawlId,
    error: run.error,
    expectedPages: expectedCount,
    returnedPages: run.pages.length,
    uniqueReturnedPages: seenAll.size,
    duplicateReturns: duplicates,
    validManifestUniquePages: validManifestHits.size,
    extraValidPages: extraValidUrls.size,
    missingCount: missingUrls.length,
    missingUrls,
    coverageRate,
    crawlMinutes: +crawlMinutes.toFixed(2),
    totalMinutes: +totalMinutes.toFixed(2),
    effectiveThroughputPerMin: +effectiveThroughputPerMin.toFixed(1),
    creditsUsed: run.creditsUsed ?? null,
    structure: {
      validPages: validCount,
      totalTokens,
      avgTokensPerPage: validCount ? Math.round(totalTokens / validCount) : 0,
      avgParagraphs: validCount ? +(sumParagraphs / validCount).toFixed(1) : 0,
      avgTableRows: validCount ? +(sumTables / validCount).toFixed(1) : 0,
      avgCodeBlocks: validCount ? +(sumCodeBlocks / validCount).toFixed(1) : 0,
      avgHeadings: validCount ? +(sumHeadings / validCount).toFixed(1) : 0,
    },
  };
}

// Main
if (!existsSync(manifestPath)) {
  console.error(`Manifest not found: ${manifestPath}`);
  process.exit(1);
}
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const sites = manifest.sites.filter(s => selectedSiteIds.includes(s.id));
if (!sites.length) {
  console.error(`No matching site IDs. Available: ${manifest.sites.map(s => s.id).join(', ')}`);
  process.exit(1);
}

await mkdir(outDir, { recursive: true });
const rawRuns = [];

for (const site of sites) {
  const maxPages = maxPagesOverride ?? Math.min(100, site.expectedUrls.length + 10);
  console.log(`\n=== Site: ${site.name} (${site.seedUrl}) | expected=${site.expectedUrls.length}, maxPages=${maxPages} ===`);
  for (const prov of selectedProviders) {
    let run;
    if (prov === 'nstdata') run = await runNstdataSiteCrawl(site, maxPages);
    else if (prov === 'firecrawl') run = await runFirecrawlSiteCrawl(site, maxPages);
    else { console.warn(`Skipping unsupported site-crawl provider: ${prov}`); continue; }

    rawRuns.push({ site, run });
    const siteDir = join(outDir, 'pages', site.id, prov);
    await mkdir(siteDir, { recursive: true });
    for (let i = 0; i < run.pages.length; i++) {
      await writeFile(join(siteDir, `${String(i + 1).padStart(3, '0')}.md`), `<!-- ${run.pages[i].url} -->\n\n${run.pages[i].markdown || ''}`);
    }
  }
}

const evaluations = [];
await withMarkdownTokenizer('cl100k_base', async (_identity, countTokens) => {
  for (const { site, run } of rawRuns) {
    evaluations.push(evaluateSiteCrawl(site, run, countTokens));
  }
});

await writeFile(join(outDir, 'site-crawl-summary.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  onlyMainContent,
  evaluations,
}, null, 2));

// Build Feishu Table 3 Ready Report (explicitly including unsupported competitors!)
const md = [];
md.push(`# 整站嵌套文档 Crawl 实测报告（${today} · 对应飞书表 3）`);
md.push('');
md.push(`- **接入方式**：全链路 Cloud Remote MCP（Nstdata \`nstdata_crawl_start\` / Firecrawl \`firecrawl_crawl\`）`);
md.push(`- **正文范围设置**：\`onlyMainContent: ${onlyMainContent}\`（两家统一口径，确保侧边栏多级嵌套目录链接可被完整发现）`);
md.push(`- **验收口径**：以各开源文档站官方 \`sitemap.xml\` 预先核定的 URL 清单为分母；仅计算正文 ≥ 100 字符的有效唯一清单页`);
md.push('');

for (const site of sites) {
  const rows = evaluations.filter(e => e.siteId === site.id);
  md.push(`## 站点：${site.name}`);
  md.push(`- 起始地址：${site.seedUrl}`);
  md.push(`- 嵌套与格式特点：${site.features.join('、')}`);
  md.push(`- 清单应抓页数：**${site.expectedUrls.length} 页**（来源：${site.sitemapUrl}）`);
  md.push('');
  md.push('| 服务商 | 原生整站 Crawl 支持 | 应抓 (页) | 有效唯一清单页 | 重复返回 (次) | **整站覆盖率** | 整批耗时 (分钟) | **有效吞吐 (页/分钟)** | 页均 Tokens | 页均代码块 | 页均表格行 |');
  md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of rows) {
    md.push(`| **${r.providerName}** | 支持（云端 MCP 实测） | ${r.expectedPages} | ${r.validManifestUniquePages} | ${r.duplicateReturns} | **${(r.coverageRate * 100).toFixed(1)}%** | ${r.crawlMinutes} | **${r.effectiveThroughputPerMin}** | ${r.structure.avgTokensPerPage} | ${r.structure.avgCodeBlocks} | ${r.structure.avgTableRows} |`);
  }
  md.push(`| **Apify** | 支持（Website Content Crawler） | — | — | — | *公开引用：99.9%* | — | — | — | — | — |`);
  md.push(`| **Jina Reader** | **不支持（仅单页 Reader）** | ${site.expectedUrls.length} | N/A | N/A | **不支持** | N/A | N/A | N/A | N/A | N/A |`);
  md.push(`| **ScrapingBee** | **不支持（需自建队列循环）** | ${site.expectedUrls.length} | N/A | N/A | **不支持** | N/A | N/A | N/A | N/A | N/A |`);
  md.push('');

  for (const r of rows) {
    if (r.missingUrls.length > 0) {
      md.push(`<details><summary>${r.providerName} 漏页清单（共 ${r.missingUrls.length} 页）</summary>`);
      md.push('');
      for (const u of r.missingUrls.slice(0, 30)) md.push(`- ${u}`);
      md.push('');
      md.push('</details>');
      md.push('');
    }
  }
}

md.push('## 竞品整站能力与公开数据说明');
md.push('- **Jina Reader**：官方定位为单 URL 转 Markdown 工具（`read_url`），**不支持**传入一个文档首页自动递归爬取整站嵌套目录。');
md.push('- **ScrapingBee**：官方定位为单 URL 反爬代理与渲染 API，**无原生整站递归 Crawl 接口**，开发者需自行编写链接提取与队列调度逻辑。');
md.push('- **Apify（公开引用）**：官方博客实测 Website Content Crawler 抓取 Shopify 帮助中心 1,000 页，有效正文 999/1,000（99.9%），两轮合计费用 `$0.249`（[原始报告](https://blog.apify.com/crawl4ai-vs-website-content-crawler/)）。');
md.push('');

await writeFile(join(outDir, 'SITE-CRAWL-REPORT.md'), md.join('\n'));
console.log(`\nSite crawl report written to ${join(outDir, 'SITE-CRAWL-REPORT.md')}`);
