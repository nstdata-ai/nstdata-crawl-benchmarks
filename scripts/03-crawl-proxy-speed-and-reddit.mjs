#!/usr/bin/env node
/**
 * 03-crawl-proxy-speed-and-reddit.mjs
 *
 * Reproduces the One-Line Crawl Proxy showcase on 6 major protected commercial & community sites
 * (Reddit r/MachineLearning, Zillow, Walmart, Amazon US, BestBuy, IKEA):
 *   - Nstdata Default vs Nstdata + Crawl Proxy (`options: { proxy: { country: "US" } }`)
 *   - Side-by-side comparison with Firecrawl (`proxy: "auto"`) and Jina Reader
 *
 * Usage:
 *   npm run bench:proxy
 *   # or: node scripts/03-crawl-proxy-speed-and-reddit.mjs
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { mcpRpcCall, scrapeViaCloudMcp } from '../src/mcp-client.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function loadEnv() {
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return;
  for (const line of (await readFile(p, 'utf8')).split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const i = s.indexOf('=');
    const k = s.slice(0, i).trim();
    const v = s.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

async function callNstdata(url, apiKey, useProxy) {
  const endpoint = 'https://mcp.nstdata.io/crawl';
  const headers = { 'X-API-Key': apiKey };
  const options = { onlyMainContent: true };
  if (useProxy) options.proxy = { country: 'US' };
  const t0 = performance.now();
  const call = await mcpRpcCall({
    endpoint,
    headers,
    method: 'tools/call',
    params: { name: 'nstdata_crawl_scrape', arguments: { url, formats: ['markdown'], mode: 'sync', options } },
    timeoutMs: 60000,
  });
  if (!call.ok) return { ok: false, ms: Math.round(performance.now() - t0), md: '' };
  const r = call.rpc?.result;
  let payload = r?.structuredContent || null;
  if (!payload && r?.content?.[0]?.text) { try { payload = JSON.parse(r.content[0].text); } catch {} }
  let md = payload?.data?.markdown || '';
  if (!md && payload?.data?.markdownRef && payload?.success !== false) {
    let offset = 0;
    const parts = [];
    for (let i = 0; i < 30; i++) {
      const rc = await mcpRpcCall({
        endpoint, headers, method: 'tools/call',
        params: { name: 'nstdata_crawl_read_result', arguments: { ref: payload.data.markdownRef, format: 'markdown', offset, length: 4000 } },
        timeoutMs: 25000,
      });
      if (!rc.ok) break;
      const rr = rc.rpc?.result;
      let rp = rr?.structuredContent || null;
      if (!rp && rr?.content?.[0]?.text) { try { rp = JSON.parse(rr.content[0].text); } catch {} }
      if (typeof rp?.text === 'string') parts.push(rp.text);
      if (typeof rp?.nextOffset === 'number' && rp.nextOffset > offset) offset = rp.nextOffset;
      else break;
    }
    md = parts.join('');
  }
  const status = payload?.data?.metadata?.statusCode ?? 200;
  return { ok: !r?.isError && payload?.success !== false && status < 400 && md.length > 0, status, ms: Math.round(performance.now() - t0), md };
}

async function callFirecrawlAuto(url, apiKey) {
  const t0 = performance.now();
  const call = await mcpRpcCall({
    endpoint: 'https://mcp.firecrawl.dev/v2/mcp',
    headers: { Authorization: `Bearer ${apiKey}` },
    method: 'tools/call',
    params: {
      name: 'firecrawl_scrape',
      arguments: { url, formats: ['markdown'], onlyMainContent: true, maxAge: 0, proxy: 'auto', objective: 'Benchmark Crawl Proxy showcase' },
    },
    timeoutMs: 65000,
  });
  if (!call.ok) return { ok: false, ms: Math.round(performance.now() - t0), md: '' };
  const r = call.rpc?.result;
  let payload = r?.structuredContent || null;
  if (!payload && r?.content?.[0]?.text) { try { payload = JSON.parse(r.content[0].text); } catch {} }
  const md = payload?.data?.markdown || payload?.markdown || '';
  return { ok: !r?.isError && md.length > 0, ms: Math.round(performance.now() - t0), md };
}

const verified = (site, res) => {
  if (!res.ok || res.md.length < 400) return false;
  const low = res.md.toLowerCase();
  if (/just a moment|access denied|blocked by network security|humans only|verify you are human/i.test(low.slice(0, 2000))) return false;
  return site.expectedAny.some(k => low.includes(k));
};

async function main() {
  await loadEnv();
  if (!process.env.NSTDATA_API_TOKEN) {
    console.error('Missing NSTDATA_API_TOKEN. Copy .env.example to .env and add your API key.');
    process.exit(1);
  }
  const sites = JSON.parse(await readFile(join(ROOT, 'datasets/proxy-showcase.json'), 'utf8'));
  const outDir = join(ROOT, 'runs/proxy-showcase');
  await mkdir(outDir, { recursive: true });

  console.log(`\n=== Live One-Line Crawl Proxy Showcase (${sites.length} major protected sites) ===\n`);
  const table = [];

  for (const site of sites) {
    const [nDef, fc, jina] = await Promise.all([
      callNstdata(site.url, process.env.NSTDATA_API_TOKEN, false),
      process.env.FIRECRAWL_API_KEY ? callFirecrawlAuto(site.url, process.env.FIRECRAWL_API_KEY) : Promise.resolve(null),
      scrapeViaCloudMcp({ provider: 'jina', url: site.url, apiKey: process.env.JINA_API_KEY || '', timeoutMs: 45000 }).then(x => ({ ok: x.ok, ms: Math.round(x.totalMs), md: x.markdown || '' })),
    ]);
    await new Promise(r => setTimeout(r, 600));
    const nProxy = await callNstdata(site.url, process.env.NSTDATA_API_TOKEN, true);

    if (nProxy.md) await writeFile(join(outDir, `${site.id}_nstdata_proxy.md`), nProxy.md);
    if (fc?.md) await writeFile(join(outDir, `${site.id}_firecrawl_auto.md`), fc.md);

    const fmt = r => (!r ? '—' : (verified(site, r) ? `PASS ${(r.ms / 1000).toFixed(1)}s (${r.md.length}c)` : `FAIL ${(r.ms / 1000).toFixed(1)}s`));
    table.push({
      Site: site.name,
      WAF: site.waf,
      'Nstdata Default': fmt(nDef),
      'Nstdata Proxy(US)': fmt(nProxy),
      'Firecrawl Auto': fmt(fc),
      'Jina Default': fmt(jina),
    });
    await new Promise(r => setTimeout(r, 1000));
  }

  console.table(table);
  console.log(`\nSaved captured Markdown bodies to: ${outDir}`);
}

main().catch(err => { console.error(err); process.exit(1); });
