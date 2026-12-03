#!/usr/bin/env node
/**
 * 04-warm-cache-ttfr.mjs
 *
 * Reproduces Nstdata Crawl's Cold vs Warm Repeat-Access Cache speedup & First-Usable-Result (TTFR)
 * on 6 representative cross-industry websites (navigators.org, aptible.com, yicai.com, hsbc.com,
 * una.edu, raspberrypi.com).
 *
 * Usage:
 *   npm run bench:cache
 *   # or: node scripts/04-warm-cache-ttfr.mjs
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { mcpRpcCall } from '../src/mcp-client.js';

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

async function measureNstdata(url, apiKey) {
  const endpoint = 'https://mcp.nstdata.io/crawl';
  const headers = { 'X-API-Key': apiKey };
  const t0 = performance.now();
  const call = await mcpRpcCall({
    endpoint, headers, method: 'tools/call',
    params: { name: 'nstdata_crawl_scrape', arguments: { url, formats: ['markdown'], mode: 'sync', options: { onlyMainContent: true } } },
    timeoutMs: 60000,
  });
  const apiMs = performance.now() - t0;
  let ttfrMs = apiMs;
  const r = call.rpc?.result;
  let payload = r?.structuredContent || null;
  if (!payload && r?.content?.[0]?.text) { try { payload = JSON.parse(r.content[0].text); } catch {} }
  let md = payload?.data?.markdown || '';
  if (!md && payload?.data?.markdownRef) {
    let offset = 0, chunks = 0;
    const parts = [];
    for (let i = 0; i < 30; i++) {
      const rc = await mcpRpcCall({
        endpoint, headers, method: 'tools/call',
        params: { name: 'nstdata_crawl_read_result', arguments: { ref: payload.data.markdownRef, format: 'markdown', offset, length: 4000 } },
        timeoutMs: 30000,
      });
      chunks++;
      if (!rc.ok) break;
      const rr = rc.rpc?.result;
      let rp = rr?.structuredContent || null;
      if (!rp && rr?.content?.[0]?.text) { try { rp = JSON.parse(rr.content[0].text); } catch {} }
      if (typeof rp?.text === 'string') parts.push(rp.text);
      if (chunks === 1) ttfrMs = performance.now() - t0;
      if (typeof rp?.nextOffset === 'number' && rp.nextOffset > offset) offset = rp.nextOffset;
      else break;
    }
    md = parts.join('');
  }
  return { apiMs: Math.round(apiMs), ttfrMs: Math.round(ttfrMs), totalMs: Math.round(performance.now() - t0), chars: md.length };
}

async function main() {
  await loadEnv();
  if (!process.env.NSTDATA_API_TOKEN) {
    console.error('Missing NSTDATA_API_TOKEN. Copy .env.example to .env and add your API key.');
    process.exit(1);
  }
  const ds = JSON.parse(await readFile(join(ROOT, 'datasets/warm-cache-showcase.json'), 'utf8'));

  console.log(`\n=== Live Nstdata Cold vs Warm Cache & TTFR Benchmark (${ds.items.length} sites) ===\n`);
  const rows = [];
  for (const item of ds.items) {
    const cold = await measureNstdata(item.url, process.env.NSTDATA_API_TOKEN);
    await new Promise(r => setTimeout(r, 3000));
    const warm = await measureNstdata(item.url, process.env.NSTDATA_API_TOKEN);
    rows.push({
      Domain: item.domain,
      'Cold API': `${cold.apiMs}ms`,
      'Cold Total': `${cold.totalMs}ms`,
      'Warm API': `${warm.apiMs}ms`,
      'Warm TTFR': `${warm.ttfrMs}ms`,
      'Warm Total': `${warm.totalMs}ms`,
      Speedup: warm.totalMs > 0 ? `${(cold.totalMs / warm.totalMs).toFixed(1)}x` : '—',
    });
  }
  console.table(rows);
}

main().catch(err => { console.error(err); process.exit(1); });
