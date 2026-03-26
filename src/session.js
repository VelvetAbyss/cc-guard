import chalk from 'chalk';
import { getPricing } from './display.js';

const DEFAULT_EST_OUTPUT = 1500; // fallback when no session history yet

const session = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  estimatedCost: 0,
};

export function addEstimate(inputTokens, model) {
  session.calls += 1;
  session.inputTokens += inputTokens;
  const pricing = getPricing(model);
  session.estimatedCost += (inputTokens / 1_000_000) * pricing.input;
}

export function addActual(_input, output, model) {
  const pricing = getPricing(model);
  session.outputTokens += output;
  session.estimatedCost += (output / 1_000_000) * pricing.output;
}

/**
 * Estimate output tokens for the next call.
 * Uses session average if we have history, otherwise a sensible default.
 */
export function estimateOutputTokens(maxTokens) {
  if (session.calls > 0 && session.outputTokens > 0) {
    const avg = Math.round(session.outputTokens / session.calls);
    // Cap at max_tokens if provided
    return maxTokens ? Math.min(avg, maxTokens) : avg;
  }
  // No history yet — use min(max_tokens/4, default) as a conservative estimate
  if (maxTokens) {
    return Math.min(Math.round(maxTokens / 4), DEFAULT_EST_OUTPUT);
  }
  return DEFAULT_EST_OUTPUT;
}

export function getSession() {
  return { ...session };
}

export function showSummary() {
  if (session.calls === 0) {
    console.log(chalk.dim('\ncc-guard: No API calls intercepted this session.'));
    return;
  }

  const totalTokens = session.inputTokens + session.outputTokens;
  console.log('');
  console.log(chalk.bold.cyan('┌─ cc-guard session summary ──────────────────────'));
  console.log(chalk.cyan('│') + ` Total calls    : ${chalk.bold(session.calls)}`);
  console.log(chalk.cyan('│') + ` Input tokens   : ${chalk.bold(session.inputTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Output tokens  : ${chalk.bold(session.outputTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Total tokens   : ${chalk.bold(totalTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Est. total cost: ${chalk.bold.yellow('$' + session.estimatedCost.toFixed(5))}`);
  console.log(chalk.bold.cyan('└─────────────────────────────────────────────────'));
}
