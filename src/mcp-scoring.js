// Industry-standard Markdown extraction quality scoring (truth_text recall, lie_text cleanliness, F1, structure, quantiles).

function normalizeWords(text) {
  if (!text || typeof text !== 'string') return [];
  // Strip markdown URLs, image links, and formatting punctuation while keeping Unicode words/numbers
  const cleaned = text
    .normalize('NFKC')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).filter(w => w.length >= 2);
}

function wordCounts(words) {
  const map = new Map();
  for (const w of words) map.set(w, (map.get(w) || 0) + 1);
  return map;
}

/**
 * Computes scrape-content-dataset-v1 style Extraction Quality metrics:
 * - truthRecall: fraction of truth_text tokens (bag-of-words overlap) present in extracted markdown
 * - lieLeakRate: fraction of lie-only tokens (words in lie_text that do NOT appear in truth_text) leaked into markdown
 * - noiseCleanliness: 1 - lieLeakRate (higher is cleaner)
 * - extractionF1: harmonic mean of truthRecall and noiseCleanliness
 * - covered: truthRecall >= 0.10 (matches Firecrawl's 10% coverage benchmark threshold)
 * - qualified: truthRecall >= 0.50 (stricter usable-content threshold)
 */
export function scoreExtraction(markdown, truthText, lieText) {
  const truthWords = normalizeWords(truthText);
  if (!truthWords.length) {
    return {
      truthRecall: null,
      lieLeakRate: null,
      noiseCleanliness: null,
      extractionF1: null,
      covered: false,
      qualified: false,
    };
  }
  const mdWords = normalizeWords(markdown);
  if (!mdWords.length) {
    return {
      truthRecall: 0,
      precision: 0,
      lieLeakRate: null,
      noiseCleanliness: null,
      extractionF1: 0,
      covered: false,
      qualified: false,
    };
  }

  const mdBag = wordCounts(mdWords);
  const truthBag = wordCounts(truthWords);

  let matchedTruth = 0;
  for (const [w, needed] of truthBag) {
    matchedTruth += Math.min(needed, mdBag.get(w) || 0);
  }
  const truthRecall = matchedTruth / truthWords.length;

  // Boilerplate leakage rate using dataset's lie_text (excluding words shared with truth_text)
  const lieOnlyWords = normalizeWords(lieText).filter(w => !truthBag.has(w));
  let lieLeakRate = null;
  let noiseCleanliness = null;
  let precision = null;
  let extractionF1 = null;

  if (lieOnlyWords.length > 0) {
    const lieBag = wordCounts(lieOnlyWords);
    let leaked = 0;
    for (const [w, count] of lieBag) {
      leaked += Math.min(count, mdBag.get(w) || 0);
    }
    lieLeakRate = leaked / lieOnlyWords.length;
    noiseCleanliness = 1 - lieLeakRate;
    // Truth-vs-lie precision: R=1, L=0 => P=1.0, F1=1.0; R=1, L=1 (raw dump) => P=0.5, F1=0.667
    precision = (truthRecall + lieLeakRate) > 0 ? truthRecall / (truthRecall + lieLeakRate) : 0;
    extractionF1 = (truthRecall + precision) > 0
      ? (2 * truthRecall * precision) / (truthRecall + precision)
      : 0;
  } else {
    precision = truthRecall > 0 ? 1 : 0;
    extractionF1 = truthRecall;
  }

  return {
    truthRecall,
    precision,
    lieLeakRate,
    noiseCleanliness,
    extractionF1,
    covered: truthRecall >= 0.10,
    qualified: truthRecall >= 0.50,
  };
}

export function inspectMarkdownStructure(markdown) {
  if (!markdown || typeof markdown !== 'string') {
    return { chars: 0, lines: 0, paragraphs: 0, headings: 0, codeBlocks: 0, tableRows: 0, listItems: 0 };
  }
  const lines = markdown.split(/\r?\n/);
  const paragraphs = markdown.split(/\r?\n\s*\r?\n/).filter(p => p.trim().length >= 30).length;
  const headings = lines.filter(l => /^#{1,6}\s+\S/.test(l)).length;
  const codeFences = lines.filter(l => /^```/.test(l.trim())).length;
  const codeBlocks = Math.floor(codeFences / 2);
  const tableRows = lines.filter(l => /^\|.*\|$/.test(l.trim())).length;
  const listItems = lines.filter(l => /^\s*([-*+]|\d+\.)\s+\S/.test(l)).length;
  return {
    chars: markdown.length,
    lines: lines.length,
    paragraphs,
    headings,
    codeBlocks,
    tableRows,
    listItems,
  };
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

export function latencyStats(values) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return { count: 0, mean: null, p50: null, p95: null, p99: null, min: null, max: null };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return {
    count: nums.length,
    mean: Math.round(mean),
    p50: Math.round(percentile(nums, 0.5)),
    p95: Math.round(percentile(nums, 0.95)),
    p99: Math.round(percentile(nums, 0.99)),
    min: Math.round(nums[0]),
    max: Math.round(nums[nums.length - 1]),
  };
}
