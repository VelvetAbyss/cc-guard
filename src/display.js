import { appendFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { execSync } from 'child_process';

// Pricing: USD per million tokens
const PRICING = {
  'claude-opus-4-5':   { input: 15,  output: 75  },
  'claude-opus-4-6':   { input: 15,  output: 75  },
  'claude-sonnet-4-5': { input: 3,   output: 15  },
  'claude-sonnet-4-6': { input: 3,   output: 15  },
  'claude-haiku-4-5':  { input: 0.8, output: 4   },
  'claude-3-5-sonnet': { input: 3,   output: 15  },
  'claude-3-5-haiku':  { input: 0.8, output: 4   },
  'claude-3-opus':     { input: 15,  output: 75  },
};
const FALLBACK_PRICING = { input: 3, output: 15 };
const LOG_FILE = join(homedir(), '.cc-guard.log');

export function getPricing(model, customPricing = {}) {
  if (customPricing[model]) return customPricing[model];
  for (const [key, val] of Object.entries(PRICING)) {
    if (model && model.startsWith(key)) return val;
  }
  return FALLBACK_PRICING;
}

function log(line) {
  try { appendFileSync(LOG_FILE, line + '\n', 'utf8'); } catch { /* non-fatal */ }
}

/**
 * Show a blocking native macOS dialog with token preview.
 * User must click "发送" or "取消" before the request proceeds.
 *
 * @param {object} opts
 * @param {number}  opts.inputTokens       - Exact count from count_tokens API
 * @param {number}  opts.estOutputTokens   - Estimated output (from session avg or heuristic)
 * @param {number}  opts.maxTokens         - max_tokens from the request payload
 * @param {string}  opts.model
 * @param {number}  opts.callNumber        - This call's sequence number in the session
 * @param {number}  opts.sessionInputTotal - Running session input token total
 * @param {object}  opts.config
 * @returns {Promise<boolean>} true = proceed, false = cancel
 */
export async function showConfirmDialog({
  inputTokens,
  estOutputTokens,
  maxTokens,
  model,
  callNumber,
  sessionInputTotal,
  config,
}) {
  const pricing = getPricing(model, config.pricing || {});
  const inputCost  = (inputTokens     / 1_000_000) * pricing.input;
  const outputCost = (estOutputTokens / 1_000_000) * pricing.output;
  const totalCost  = inputCost + outputCost;
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);

  // Format numbers for display
  const fmt    = (n) => n.toLocaleString('en-US');
  const fmtUSD = (n) => '$' + n.toFixed(5);

  // Build the dialog message (plain text, osascript doesn't support ANSI)
  const lines = [
    `模型: ${model}`,
    `时间: ${ts}`,
    '─────────────────────────────────────',
    `Input tokens  : ${fmt(inputTokens)}  (精确值)`,
    `Output 上限   : ${fmt(maxTokens)}  (max_tokens)`,
    `Output 预估   : ~${fmt(estOutputTokens)}  (session 均值)`,
    '─────────────────────────────────────',
    `Input 费用    : ${fmtUSD(inputCost)}`,
    `Output 预估费 : ~${fmtUSD(outputCost)}`,
    `预计总费用    : ~${fmtUSD(totalCost)}`,
    '─────────────────────────────────────',
    `本次 call #${callNumber}  |  session input 累计: ${fmt(sessionInputTotal)} tokens`,
  ];
  const message = lines.join('\\n');

  // Log to file
  log(`[${ts}] call #${callNumber} | ${model} | input: ${fmt(inputTokens)} | est.output: ~${fmt(estOutputTokens)} | ~${fmtUSD(totalCost)}`);

  // Show blocking native dialog — waits for user click
  const safe = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  try {
    execSync(
      `osascript -e 'display dialog "${safe(message)}" buttons {"取消", "发送"} default button "发送" cancel button "取消" with title "cc-guard — 发送前预览"'`,
      { stdio: 'ignore', timeout: 120000 }  // 2-minute timeout
    );
    log(`[${ts}] ✓ user confirmed`);
    return true;
  } catch {
    // User clicked 取消, or dialog timed out
    log(`[${ts}] ✗ user cancelled`);
    return false;
  }
}
