#!/usr/bin/env node
/**
 * 01-clean-markdown-and-tokens.mjs
 *
 * Reproduces Nstdata Crawl's AI-ready Markdown cleanliness & Token compression advantages
 * side-by-side against Firecrawl and Jina Reader over Cloud Remote MCP using real
 * tiktoken (cl100k_base) token counting and ground-truth truth/lie scoring.
 *
 * Usage:
 *   npm run bench:markdown
 *   # or: node scripts/01-clean-markdown-and-tokens.mjs
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrapeViaCloudMcp } from '../src/mcp-client.js';
import { scoreExtraction } from '../src/mcp-scoring.js';
import { withMarkdownTokenizer } from '../src/markdown-tokens.js';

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

async function main() {
  await loadEnv();
  if (!process.env.NSTDATA_API_TOKEN) {
    console.error('Missing NSTDATA_API_TOKEN. Copy .env.example to .env and add your API key.');
    process.exit(1);
  }
  const providers = ['nstdata', ...(process.env.FIRECRAWL_API_KEY ? ['firecrawl'] : []), 'jina'];
  const ds = JSON.parse(await readFile(join(ROOT, 'datasets/clean-markdown-showcase.json'), 'utf8'));
  const outDir = join(ROOT, 'runs/clean-markdown');
  await mkdir(outDir, { recursive: true });

  console.log(`\n=== Live Cloud MCP Clean Markdown & Token Benchmark (${ds.items.length} sites x ${providers.join(', ')}) ===\n`);

  const table = [];
  await withMarkdownTokenizer(async countTokens => {
    for (const item of ds.items) {
      const results = await Promise.all(providers.map(p => scrapeViaCloudMcp({
        provider: p,
        url: item.url,
        apiKey: p === 'nstdata'
          ? process.env.NSTDATA_API_TOKEN
          : (p === 'firecrawl' ? process.env.FIRECRAWL_API_KEY : (process.env.JINA_API_KEY || '')),
        timeoutMs: 60000,
      })));

      const row = { Domain: item.domain };
      for (const res of results) {
        const md = res.markdown || '';
        const tok = md ? countTokens(md) : 0;
        const sc = scoreExtraction({ markdown: md, truthText: item.truthText, lieText: item.lieText });
        await writeFile(join(outDir, `${item.domain}_${res.provider}.md`), md);
        row[`${res.provider} Tokens`] = tok.toLocaleString();
        row[`${res.provider} Clean`] = sc.noiseCleanliness != null ? `${(sc.noiseCleanliness * 100).toFixed(0)}%` : 'N/A';
        row[`${res.provider} F1`] = sc.extractionF1 != null ? sc.extractionF1.toFixed(2) : 'N/A';
      }
      table.push(row);
    }
  });

  console.table(table);
  console.log(`\nSide-by-side raw Markdown outputs saved to: ${outDir}`);
}

main().catch(err => { console.error(err); process.exit(1); });
