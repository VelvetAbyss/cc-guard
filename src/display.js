import chalk from 'chalk';
import { createInterface } from 'readline';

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

export function getPricing(model, customPricing = {}) {
  if (customPricing[model]) return customPricing[model];
  // Match by prefix in case model has a date suffix
  for (const [key, val] of Object.entries(PRICING)) {
    if (model && model.startsWith(key)) return val;
  }
  return FALLBACK_PRICING;
}

export function displayRequest({ inputTokens, model, sessionCallCount, sessionTotalTokens, config }) {
  const pricing = getPricing(model, config.pricing || {});
  const estimatedCost = (inputTokens / 1_000_000) * pricing.input;

  console.log('');
  console.log(chalk.bold.blue('┌─ cc-guard ──────────────────────────────────────'));
  console.log(chalk.blue('│') + ` Input tokens : ${chalk.bold(inputTokens.toLocaleString())}`);
  if (config.showCostEstimate !== false) {
    console.log(chalk.blue('│') + ` Est. cost    : ${chalk.yellow('$' + estimatedCost.toFixed(5))}`);
  }
  console.log(chalk.blue('│') + ` Model        : ${chalk.cyan(model || 'unknown')}`);
  console.log(chalk.blue('│') + ` Session      : call #${sessionCallCount} | total ${sessionTotalTokens.toLocaleString()} tokens`);
  console.log(chalk.bold.blue('└─────────────────────────────────────────────────'));
}

export async function displayAndMaybeGate({ inputTokens, model, sessionCallCount, sessionTotalTokens, config }) {
  displayRequest({ inputTokens, model, sessionCallCount, sessionTotalTokens, config });

  const threshold = config.threshold ?? 50000;
  const gate = config.gate !== false;

  if (gate && inputTokens > threshold) {
    const answer = await promptUser(
      chalk.yellow(`⚠  超过阈值 ${threshold.toLocaleString()} tokens，是否继续？`) + chalk.dim(' [y/N] ')
    );
    if (!answer.toLowerCase().startsWith('y')) {
      return false; // blocked
    }
  }

  return true; // proceed
}

function promptUser(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}
