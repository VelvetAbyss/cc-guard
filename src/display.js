import { appendFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { execSync } from 'child_process';

// Pricing in USD per million tokens
const PRICING = {
  'claude-opus-4-5':     { input: 15,  output: 75  },
  'claude-opus-4-6':     { input: 15,  output: 75  },
  'claude-sonnet-4-5':   { input: 3,   output: 15  },
  'claude-sonnet-4-6':   { input: 3,   output: 15  },
  'claude-haiku-4-5':    { input: 0.8, output: 4   },
  'claude-3-5-sonnet':   { input: 3,   output: 15  },
  'claude-3-5-haiku':    { input: 0.8, output: 4   },
  'claude-3-opus':       { input: 15,  output: 75  },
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
  try {
    appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch { /* non-fatal */ }
}

/**
 * Show a macOS system notification. Non-blocking.
 * Works even when Claude Code TUI owns the terminal.
 */
function notify(title, message) {
  const safe = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  try {
    execSync(
      `osascript -e 'display notification "${safe(message)}" with title "${safe(title)}"'`,
      { stdio: 'ignore', timeout: 3000 }
    );
  } catch { /* non-fatal if osascript unavailable */ }
}

/**
 * Show a macOS dialog and wait for user click. Blocking.
 * Returns true if user clicked "继续", false if "取消".
 */
function dialog(message) {
  const safe = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  try {
    execSync(
      `osascript -e 'display dialog "${safe(message)}" buttons {"取消", "继续"} default button "继续" with icon caution'`,
      { stdio: 'ignore', timeout: 30000 }
    );
    return true; // clicked 继续
  } catch {
    return false; // clicked 取消 or timed out
  }
}

export async function displayAndMaybeGate({ inputTokens, model, sessionCallCount, sessionTotalTokens, config }) {
  const pricing = getPricing(model, config.pricing || {});
  const estimatedCost = (inputTokens / 1_000_000) * pricing.input;
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const threshold = config.threshold ?? 50000;
  const gate = config.gate !== false;

  // Always log to file
  const logLine = `[${ts}] call #${sessionCallCount} | ${model} | ${inputTokens.toLocaleString()} tokens | $${estimatedCost.toFixed(5)} | session total: ${sessionTotalTokens.toLocaleString()}`;
  log(logLine);

  // Build notification message
  const costStr = config.showCostEstimate !== false ? ` | $${estimatedCost.toFixed(5)}` : '';
  const notifMsg = `${inputTokens.toLocaleString()} tokens${costStr} | call #${sessionCallCount}, session total ${sessionTotalTokens.toLocaleString()}`;
  notify(`cc-guard · ${model}`, notifMsg);

  // Gate: show a blocking native dialog when over threshold
  if (gate && inputTokens > threshold) {
    const dialogMsg = `⚠ 本次请求超过阈值\\n\\n模型: ${model}\\nInput tokens: ${inputTokens.toLocaleString()}\\n预估费用: $${estimatedCost.toFixed(5)}\\n阈值: ${threshold.toLocaleString()} tokens\\n\\n是否继续发送？`;
    log(`[${ts}] ⚠ over threshold (${inputTokens} > ${threshold}), waiting for user confirmation`);
    const proceed = dialog(dialogMsg);
    if (!proceed) {
      log(`[${ts}] ✗ blocked by user`);
      return false;
    }
    log(`[${ts}] ✓ user confirmed, proceeding`);
  }

  return true;
}
