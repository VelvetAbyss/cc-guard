import chalk from 'chalk';
import { createInterface } from 'readline';
import { appendFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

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

/**
 * Write to stderr so Claude Code's TUI doesn't swallow it,
 * and append to ~/.cc-guard.log for persistent record.
 */
function eprint(line) {
  process.stderr.write(line + '\n');
  try {
    appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch { /* non-fatal */ }
}

export function displayRequest({ inputTokens, model, sessionCallCount, sessionTotalTokens, config }) {
  const pricing = getPricing(model, config.pricing || {});
  const estimatedCost = (inputTokens / 1_000_000) * pricing.input;
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);

  eprint('');
  eprint(chalk.bold.blue('┌─ cc-guard ──────────────────────────────────────'));
  eprint(chalk.blue('│') + ` Input tokens : ${chalk.bold(inputTokens.toLocaleString())}`);
  if (config.showCostEstimate !== false) {
    eprint(chalk.blue('│') + ` Est. cost    : ${chalk.yellow('$' + estimatedCost.toFixed(5))}`);
  }
  eprint(chalk.blue('│') + ` Model        : ${chalk.cyan(model || 'unknown')}`);
  eprint(chalk.blue('│') + ` Session      : call #${sessionCallCount} | total ${sessionTotalTokens.toLocaleString()} tokens`);
  eprint(chalk.blue('│') + ` Time         : ${ts}`);
  eprint(chalk.bold.blue('└─────────────────────────────────────────────────'));
}

export async function displayAndMaybeGate({ inputTokens, model, sessionCallCount, sessionTotalTokens, config }) {
  displayRequest({ inputTokens, model, sessionCallCount, sessionTotalTokens, config });

  const threshold = config.threshold ?? 50000;
  const gate = config.gate !== false;

  if (gate && inputTokens > threshold) {
    eprint(chalk.yellow(`⚠  超过阈值 ${threshold.toLocaleString()} tokens，是否继续？`) + chalk.dim(' [y/N] '));
    const answer = await promptUser();
    if (!answer.toLowerCase().startsWith('y')) {
      eprint(chalk.red('✗  已阻断请求'));
      return false;
    }
  }

  return true;
}

function promptUser() {
  return new Promise((resolve) => {
    // Write prompt to stderr, read answer from stdin
    process.stderr.write(chalk.dim('> '));
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    rl.once('line', (line) => {
      rl.close();
      resolve(line);
    });
    rl.once('close', () => resolve(''));
  });
}
