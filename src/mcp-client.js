// Lightweight Streamable HTTP MCP client for Nstdata, Firecrawl, Jina, and Apify Cloud MCPs.
import { performance } from 'node:perf_hooks';

export const MCP_PROVIDERS = {
  nstdata: {
    name: 'Nstdata',
    defaultUrl: 'https://mcp.nstdata.io/crawl',
    envKey: 'NSTDATA_API_TOKEN',
    envUrl: 'NSTDATA_MCP_URL',
    requiresKey: true,
    // Public pay-as-you-go rate from workbench/products.js ($0.0012 / page = $1.20 / 1k pages)
    billingModel: 'per_page',
    defaultPricePer1kUsd: 1.2,
  },
  firecrawl: {
    name: 'Firecrawl',
    defaultUrl: 'https://mcp.firecrawl.dev/v2/mcp',
    envKey: 'FIRECRAWL_API_KEY',
    envUrl: 'FIRECRAWL_MCP_URL',
    requiresKey: false, // supports keyless rate-limited tier or Bearer key
    // Official pricing: Hobby $16/mo (5k credits = $3.20/1k), Standard $83/mo (100k = $0.83/1k)
    billingModel: 'per_credit',
    defaultPricePer1kUsd: 3.2,
  },
  jina: {
    name: 'Jina Reader',
    defaultUrl: 'https://mcp.jina.ai/v1',
    envKey: 'JINA_API_KEY',
    envUrl: 'JINA_MCP_URL',
    requiresKey: false, // keyless ~20 RPM
    // Official Jina token pricing: $50 / 1B output tokens = $0.05 / 1M output tokens
    billingModel: 'per_1m_tokens',
    defaultPricePer1mTokensUsd: 0.05,
    defaultPricePer1kUsd: null,
  },
  apify: {
    name: 'Apify',
    defaultUrl: 'https://mcp.apify.com',
    envKey: 'APIFY_TOKEN',
    envUrl: 'APIFY_MCP_URL',
    requiresKey: true,
    // Public Apify Web Fetch pricing: $1.50 per 1,000 successful fetches
    billingModel: 'per_page',
    defaultPricePer1kUsd: 1.5,
  },
};

let rpcCounter = 1;

function parseMcpBody(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  // Parse SSE stream (`event: message\ndata: {...}`)
  const dataLines = [];
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload && payload !== '[DONE]') dataLines.push(payload);
    }
  }
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try { return JSON.parse(dataLines[i]); } catch {}
  }
  throw new Error(`Unparseable MCP response: ${trimmed.slice(0, 200)}`);
}

export async function mcpRpcCall({ endpoint, headers = {}, method, params = {}, timeoutMs = 60000 }) {
  const id = rpcCounter++;
  const started = performance.now();
  const safeTimeout = Math.max(1000, Math.round(Number(timeoutMs) || 60000));
  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(safeTimeout),
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const headersMs = performance.now() - started;
  const rawText = await res.text();
  const totalMs = performance.now() - started;
  const sessionId = res.headers.get('mcp-session-id') || null;
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: res.status,
      headersMs,
      totalMs,
      sessionId,
      error: `HTTP ${res.status}: ${rawText.slice(0, 300)}`,
      rpc: null,
    };
  }
  let rpc = null;
  try {
    rpc = parseMcpBody(rawText);
  } catch (err) {
    return { ok: false, httpStatus: res.status, headersMs, totalMs, sessionId, error: err.message, rpc: null };
  }
  if (rpc?.error) {
    return {
      ok: false,
      httpStatus: res.status,
      headersMs,
      totalMs,
      sessionId,
      error: `RPC ${rpc.error.code ?? ''}: ${rpc.error.message ?? JSON.stringify(rpc.error)}`,
      rpc,
    };
  }
  return { ok: true, httpStatus: res.status, headersMs, totalMs, sessionId, error: null, rpc };
}

function authHeadersFor(provider, apiKey) {
  if (!apiKey) return {};
  if (provider === 'nstdata') return { 'X-API-Key': apiKey };
  return { Authorization: `Bearer ${apiKey}` };
}

function extractTextContent(result) {
  if (!result) return '';
  if (Array.isArray(result.content)) {
    return result.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n');
  }
  return '';
}

function parseJinaYamlMarkdown(rawText) {
  if (!rawText) return { markdown: '', title: null };
  // Jina MCP returns YAML-ish text:
  // url: ...
  // title: ...
  // content: >-
  //   line 1
  //   line 2
  const titleMatch = rawText.match(/^title:\s*(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : null;
  const contentIdx = rawText.search(/^content:\s*/m);
  if (contentIdx < 0) return { markdown: rawText.trim(), title };
  const after = rawText.slice(contentIdx).replace(/^content:\s*/, '');
  const lines = after.split(/\r?\n/);
  const first = lines[0]?.trim() || '';
  if (/^[>|][+-]?$/.test(first)) {
    const bodyLines = lines.slice(1);
    // Stop if another top-level YAML key appears (unindented `key:`)
    const collected = [];
    for (const line of bodyLines) {
      if (line.length > 0 && !/^\s/.test(line) && /^[a-zA-Z0-9_-]+:\s*/.test(line)) break;
      collected.push(line.replace(/^  /, ''));
    }
    return { markdown: collected.join('\n').trim(), title };
  }
  // Inline quoted or plain string
  let inline = after.trim();
  if ((inline.startsWith('"') && inline.endsWith('"')) || (inline.startsWith("'") && inline.endsWith("'"))) {
    try { inline = JSON.parse(inline); } catch { inline = inline.slice(1, -1); }
  }
  return { markdown: inline, title };
}

export function classifyError({ ok, httpStatus, targetStatus, error, markdown }) {
  const errLower = String(error || '').toLowerCase();
  const mdLower = String(markdown || '').slice(0, 2000).toLowerCase();
  if (errLower.includes('timeout') || errLower.includes('aborted') || errLower.includes('timed out')) return 'timeout';
  if (httpStatus === 429 || targetStatus === 429 || errLower.includes('429') || errLower.includes('rate limit')) return 'rate_limited_429';
  if (httpStatus === 401 || httpStatus === 403 && !targetStatus && errLower.includes('auth')) return 'auth_error';
  if (
    targetStatus === 403 ||
    /your connection needs to be verified|checking your browser|just a moment|cloudflare|captcha|verify you are human|access denied|attention required/i.test(mdLower)
  ) {
    return /captcha|verify you are human|connection needs to be verified/i.test(mdLower) ? 'captcha_challenge' : 'blocked_403';
  }
  if (!ok) {
    if (errLower.includes('parse') || errLower.includes('json')) return 'parse_error';
    if (errLower.includes('fetch failed') || errLower.includes('econn') || errLower.includes('enotfound')) return 'network_error';
    return 'provider_error';
  }
  if (targetStatus && targetStatus >= 400) return `target_http_${targetStatus}`;
  if (!markdown || !markdown.trim()) return 'empty_content';
  return 'ok';
}

export async function scrapeViaCloudMcp({
  provider,
  url,
  apiKey = '',
  endpoint = null,
  timeoutMs = 60000,
  nstdataJsRender = null,
}) {
  const meta = MCP_PROVIDERS[provider];
  if (!meta) throw new Error(`Unsupported MCP provider: ${provider}`);
  const targetEndpoint = endpoint || meta.defaultUrl;
  const headers = authHeadersFor(provider, apiKey);
  const t0 = performance.now();

  try {
    if (provider === 'nstdata') {
      const options = { onlyMainContent: true };
      if (nstdataJsRender) options.jsRender = nstdataJsRender;
      const call = await mcpRpcCall({
        endpoint: targetEndpoint,
        headers,
        method: 'tools/call',
        params: {
          name: 'nstdata_crawl_scrape',
          arguments: { url, formats: ['markdown'], mode: 'sync', options },
        },
        timeoutMs,
      });
      const scrapeMs = call.totalMs;
      if (!call.ok) {
        return {
          provider, url, ok: false, httpStatus: call.httpStatus, targetStatus: null,
          scrapeMs, readRefMs: 0, totalMs: performance.now() - t0,
          creditsUsed: null, taskId: null, truncated: null, markdown: '',
          error: call.error,
          errorCategory: classifyError({ ok: false, httpStatus: call.httpStatus, error: call.error }),
        };
      }
      const resObj = call.rpc?.result;
      const text = extractTextContent(resObj);
      let payload = resObj?.structuredContent || null;
      if (!payload && text) {
        try { payload = JSON.parse(text); } catch {}
      }
      const isErr = Boolean(resObj?.isError) || payload?.success === false || payload?.status === 'failed' || payload?.status === 'expired';
      let markdown = payload?.data?.markdown ?? '';
      let readRefMs = 0;
      let refReads = 0;
      const markdownRef = payload?.data?.markdownRef;
      if (!markdown && markdownRef && !isErr) {
        let offset = 0;
        const chunks = [];
        const refStart = performance.now();
        while (refReads < 40) {
          const remaining = Math.max(5000, Math.round(timeoutMs - (performance.now() - t0)));
          const readCall = await mcpRpcCall({
            endpoint: targetEndpoint,
            headers,
            method: 'tools/call',
            params: {
              name: 'nstdata_crawl_read_result',
              arguments: { ref: markdownRef, format: 'markdown', offset, length: 4000 },
            },
            timeoutMs: remaining,
          });
          refReads++;
          if (!readCall.ok) break;
          const rObj = readCall.rpc?.result;
          let rPayload = rObj?.structuredContent || null;
          if (!rPayload) {
            const rt = extractTextContent(rObj);
            try { rPayload = JSON.parse(rt); } catch {}
          }
          if (typeof rPayload?.text === 'string') chunks.push(rPayload.text);
          if (typeof rPayload?.nextOffset === 'number' && rPayload.nextOffset > offset) {
            offset = rPayload.nextOffset;
          } else {
            break;
          }
        }
        readRefMs = performance.now() - refStart;
        markdown = chunks.join('');
      }
      const targetStatus = payload?.data?.metadata?.statusCode ?? payload?.data?.metadata?.status ?? null;
      const totalMs = performance.now() - t0;
      const error = isErr ? (payload?.errorMessage || payload?.errorCode || text.slice(0, 300) || 'Nstdata task failed') : null;
      const ok = !isErr && Boolean(markdown && markdown.trim());
      return {
        provider, url, ok,
        httpStatus: call.httpStatus,
        targetStatus: typeof targetStatus === 'number' ? targetStatus : null,
        scrapeMs, readRefMs, totalMs,
        creditsUsed: payload?.creditsUsed ?? payload?.data?.creditsUsed ?? 1, // default 1 credit/scrape if omitted
        creditsObserved: payload?.creditsUsed ?? payload?.data?.creditsUsed ?? null,
        taskId: payload?.id ?? null,
        truncated: payload?.data?.truncated ?? null,
        refReads,
        markdown,
        error,
        errorCategory: classifyError({ ok, httpStatus: call.httpStatus, targetStatus, error, markdown }),
      };
    }

    if (provider === 'firecrawl') {
      const call = await mcpRpcCall({
        endpoint: targetEndpoint,
        headers,
        method: 'tools/call',
        params: {
          name: 'firecrawl_scrape',
          arguments: { url, formats: ['markdown'], onlyMainContent: true, maxAge: 0 },
        },
        timeoutMs,
      });
      const totalMs = performance.now() - t0;
      if (!call.ok) {
        return {
          provider, url, ok: false, httpStatus: call.httpStatus, targetStatus: null,
          scrapeMs: call.totalMs, readRefMs: 0, totalMs,
          creditsUsed: null, creditsObserved: null, taskId: null, truncated: null, markdown: '',
          error: call.error,
          errorCategory: classifyError({ ok: false, httpStatus: call.httpStatus, error: call.error }),
        };
      }
      const resObj = call.rpc?.result;
      const text = extractTextContent(resObj);
      let payload = resObj?.structuredContent || null;
      if (!payload && text) {
        try { payload = JSON.parse(text); } catch {}
      }
      const isErr = Boolean(resObj?.isError) || Boolean(payload?.error);
      const markdown = typeof payload?.markdown === 'string'
        ? payload.markdown
        : (typeof payload?.data?.markdown === 'string' ? payload.data.markdown : (!isErr && !payload ? text : ''));
      const targetStatus = payload?.metadata?.statusCode ?? payload?.data?.metadata?.statusCode ?? null;
      const creditsObserved = payload?.creditsCost ?? payload?.metadata?.creditsUsed ?? null;
      const error = isErr ? (typeof payload?.error === 'string' ? payload.error : text.slice(0, 300)) : null;
      const ok = !isErr && Boolean(markdown && markdown.trim());
      return {
        provider, url, ok,
        httpStatus: call.httpStatus,
        targetStatus: typeof targetStatus === 'number' ? targetStatus : null,
        scrapeMs: call.totalMs, readRefMs: 0, totalMs,
        creditsUsed: creditsObserved ?? 1,
        creditsObserved,
        taskId: payload?.scrape_id ?? payload?.metadata?.scrapeId ?? null,
        truncated: null,
        markdown,
        error,
        errorCategory: classifyError({ ok, httpStatus: call.httpStatus, targetStatus, error, markdown }),
      };
    }

    if (provider === 'jina') {
      const call = await mcpRpcCall({
        endpoint: targetEndpoint,
        headers,
        method: 'tools/call',
        params: {
          name: 'read_url',
          arguments: { url },
        },
        timeoutMs,
      });
      const totalMs = performance.now() - t0;
      if (!call.ok) {
        return {
          provider, url, ok: false, httpStatus: call.httpStatus, targetStatus: null,
          scrapeMs: call.totalMs, readRefMs: 0, totalMs,
          creditsUsed: null, creditsObserved: null, taskId: null, truncated: null, markdown: '',
          error: call.error,
          errorCategory: classifyError({ ok: false, httpStatus: call.httpStatus, error: call.error }),
        };
      }
      const resObj = call.rpc?.result;
      const text = extractTextContent(resObj);
      const isErr = Boolean(resObj?.isError);
      const { markdown } = isErr ? { markdown: '' } : parseJinaYamlMarkdown(text);
      const error = isErr ? text.slice(0, 300) : null;
      const ok = !isErr && Boolean(markdown && markdown.trim());
      return {
        provider, url, ok,
        httpStatus: call.httpStatus,
        targetStatus: ok ? 200 : null,
        scrapeMs: call.totalMs, readRefMs: 0, totalMs,
        creditsUsed: 1,
        creditsObserved: null,
        taskId: null,
        truncated: null,
        markdown,
        error,
        errorCategory: classifyError({ ok, httpStatus: call.httpStatus, error, markdown }),
      };
    }

    if (provider === 'apify') {
      // Apify Cloud MCP: initialize session then call rag-web-browser or fetch tool
      const call = await mcpRpcCall({
        endpoint: targetEndpoint,
        headers,
        method: 'tools/call',
        params: {
          name: 'apify-slash-rag-web-browser',
          arguments: { query: url, maxResults: 1, outputFormats: ['markdown'] },
        },
        timeoutMs,
      });
      const totalMs = performance.now() - t0;
      if (!call.ok) {
        return {
          provider, url, ok: false, httpStatus: call.httpStatus, targetStatus: null,
          scrapeMs: call.totalMs, readRefMs: 0, totalMs,
          creditsUsed: null, creditsObserved: null, taskId: null, truncated: null, markdown: '',
          error: call.error,
          errorCategory: classifyError({ ok: false, httpStatus: call.httpStatus, error: call.error }),
        };
      }
      const resObj = call.rpc?.result;
      const text = extractTextContent(resObj);
      const isErr = Boolean(resObj?.isError);
      let markdown = '';
      if (!isErr) {
        try {
          const parsed = JSON.parse(text);
          const first = Array.isArray(parsed) ? parsed[0] : parsed;
          markdown = first?.markdown || first?.text || text;
        } catch {
          markdown = text;
        }
      }
      const error = isErr ? text.slice(0, 300) : null;
      const ok = !isErr && Boolean(markdown && markdown.trim());
      return {
        provider, url, ok,
        httpStatus: call.httpStatus,
        targetStatus: ok ? 200 : null,
        scrapeMs: call.totalMs, readRefMs: 0, totalMs,
        creditsUsed: 1,
        creditsObserved: null,
        taskId: null,
        truncated: null,
        markdown,
        error,
        errorCategory: classifyError({ ok, httpStatus: call.httpStatus, error, markdown }),
      };
    }
  } catch (err) {
    const totalMs = performance.now() - t0;
    const msg = err?.name === 'TimeoutError' ? `Timeout after ${timeoutMs}ms` : (err?.message || String(err));
    return {
      provider, url, ok: false, httpStatus: null, targetStatus: null,
      scrapeMs: totalMs, readRefMs: 0, totalMs,
      creditsUsed: null, creditsObserved: null, taskId: null, truncated: null, markdown: '',
      error: msg,
      errorCategory: classifyError({ ok: false, error: msg }),
    };
  }
}
