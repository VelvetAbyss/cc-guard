import chalk from 'chalk';
import { getPricing } from './display.js';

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

export function getSession() {
  return { ...session };
}

export function showSummary() {
  if (session.calls === 0) {
    // Summary shown after TUI exits — stdout is fine here
    console.log(chalk.dim('\ncc-guard: No API calls intercepted this session.'));
    return;
  }

  const totalTokens = session.inputTokens + session.outputTokens;
  const sep = '─'.repeat(49);
  console.log('');
  console.log(chalk.bold.cyan(`┌─ cc-guard session summary ${sep.slice(27)}`));
  console.log(chalk.cyan('│') + ` Total calls    : ${chalk.bold(session.calls)}`);
  console.log(chalk.cyan('│') + ` Input tokens   : ${chalk.bold(session.inputTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Output tokens  : ${chalk.bold(session.outputTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Total tokens   : ${chalk.bold(totalTokens.toLocaleString())}`);
  console.log(chalk.cyan('│') + ` Est. total cost: ${chalk.bold.yellow('$' + session.estimatedCost.toFixed(5))}`);
  console.log(chalk.bold.cyan('└' + sep));
}
