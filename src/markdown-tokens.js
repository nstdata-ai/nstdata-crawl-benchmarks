import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { BenchmarkError, requireValue } from './schema.js';

const require = createRequire(import.meta.url);

export async function withMarkdownTokenizer(encoding, action) {
    requireValue(['cl100k_base', 'o200k_base'].includes(encoding), 'INVALID_TOKEN_ENCODING');
    const manifest = JSON.parse(await readFile(join(dirname(require.resolve('tiktoken')), 'package.json'), 'utf8'));
    requireValue(manifest.version === '1.0.22', 'TOKENIZER_VERSION_MISMATCH');
    const ranks = await readFile(require.resolve(`tiktoken/encoders/${encoding}.json`));
    const { Tiktoken } = await import('tiktoken/lite');
    const { bpe_ranks, special_tokens, pat_str } = JSON.parse(ranks.toString('utf8'));
    const encoder = new Tiktoken(bpe_ranks, special_tokens, pat_str);
    try {
        return await action({ status: 'counted', implementation: 'tiktoken', version: manifest.version, encoding,
            encodingSha256: createHash('sha256').update(ranks).digest('hex'), normalization: 'none',
            specialTokens: 'ordinary-text', scope: 'latest-invocation-pages' }, text => {
            try { return encoder.encode(text, [], []).length; }
            catch { throw new BenchmarkError('TOKENIZATION_FAILED'); }
        });
    } finally { encoder.free(); }
}

function totals(rows) {
    const intended = rows.filter(row => row.requestIntents > 0);
    const completeJobs = intended.filter(row => row.latestMarkdownTokens !== null).length;
    const knownTokens = intended.reduce((n, row) => n + (row.latestTokenEvidence?.knownTokens ?? 0), 0);
    return { intendedJobs: intended.length, completeJobs,
        countedPages: intended.reduce((n, row) => n + (row.latestTokenEvidence?.countedPages ?? 0), 0),
        missingPages: intended.reduce((n, row) => n + (row.latestTokenEvidence?.missingPages ?? 0), 0),
        knownTokens, totalTokens: intended.length > 0 && completeJobs === intended.length ? knownTokens : null };
}

export function addMarkdownTokens(summary, state, identity, counts) {
    summary.tokenEvidence = identity;
    for (let i = 0; i < state.jobs.length; i++) {
        const result = state.jobs[i].lastResult, row = summary.jobs[i];
        if (!result) continue;
        const observed = result.pages.filter(page => page.markdownSha256 !== null);
        const knownTokens = observed.reduce((n, page) => n + counts.get(page.markdownSha256), 0);
        row.latestTokenEvidence = { countedPages: observed.length, missingPages: result.pages.length - observed.length,
            collectionComplete: result.collectionComplete, knownTokens };
        row.latestMarkdownTokens = result.collectionComplete && result.pages.length > 0 && observed.length === result.pages.length ? knownTokens : null;
    }
    const scene = ['provider', 'operation', 'mode', 'sdkVersion', 'contentPolicy', 'ruleHash', 'executionConfigHash', 'crawlConfigHash', 'renderConfigHash'];
    for (const group of summary.groups) group.markdownTokens = totals(summary.jobs.filter(row => scene.every(key => row[key] === group[key])));
    summary.markdownTokens = totals(summary.jobs);
    summary.limitations.push('MARKDOWN_TOKENS_NOT_MODEL_USAGE');
}
