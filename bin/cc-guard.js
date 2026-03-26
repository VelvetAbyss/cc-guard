#!/usr/bin/env node
import { program } from 'commander';
import { spawn } from 'child_process';
import { writeFileSync, readFileSync, existsSync, unlinkSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { createInterface } from 'readline';
import { createProxyServer } from '../src/proxy.js';
import { loadConfig, saveConfig, initConfig, CONFIG_PATH } from '../src/config.js';
import { showSummary } from '../src/session.js';

const PID_FILE = join(homedir(), '.cc-guard.pid');

program
  .name('cc-guard')
  .description('Token usage estimator proxy for Claude Code — see costs before they happen')
  .version('0.1.0');

// ── cc-guard start ────────────────────────────────────────────────────────────
program
  .command('start')
  .description('Start the proxy in the background')
  .option('-p, --port <number>', 'Port to listen on (default: from config)')
  .action(async (opts) => {
    const config = loadConfig();
    const port = parseInt(opts.port) || config.port;

    if (existsSync(PID_FILE)) {
      const pid = readFileSync(PID_FILE, 'utf8').trim();
      console.log(`cc-guard is already running (PID ${pid}).`);
      console.log(`Run: ANTHROPIC_BASE_URL=http://localhost:${port}`);
      process.exit(0);
    }

    const server = createProxyServer(config);
    server.listen(port, '127.0.0.1', () => {
      writeFileSync(PID_FILE, String(process.pid), 'utf8');
      console.log(`cc-guard listening on http://localhost:${port}`);
      console.log(`Set: export ANTHROPIC_BASE_URL=http://localhost:${port}`);
    });

    // Keep alive
    process.on('SIGTERM', () => {
      cleanup();
      process.exit(0);
    });
    process.on('SIGINT', () => {
      cleanup();
      process.exit(0);
    });
  });

// ── cc-guard stop ─────────────────────────────────────────────────────────────
program
  .command('stop')
  .description('Stop the background proxy')
  .action(() => {
    if (!existsSync(PID_FILE)) {
      console.log('cc-guard is not running.');
      process.exit(0);
    }

    const pid = parseInt(readFileSync(PID_FILE, 'utf8').trim(), 10);
    try {
      process.kill(pid, 'SIGTERM');
      unlinkSync(PID_FILE);
      console.log(`cc-guard stopped (PID ${pid}).`);
    } catch (err) {
      console.error(`Failed to stop cc-guard (PID ${pid}): ${err.message}`);
      unlinkSync(PID_FILE);
    }
  });

// ── cc-guard status ───────────────────────────────────────────────────────────
program
  .command('status')
  .description('Show proxy status and current config')
  .action(() => {
    const config = loadConfig();
    const running = existsSync(PID_FILE);
    let pid = null;

    if (running) {
      pid = readFileSync(PID_FILE, 'utf8').trim();
      // Verify the process is actually alive
      try {
        process.kill(parseInt(pid), 0);
      } catch {
        unlinkSync(PID_FILE);
        pid = null;
      }
    }

    console.log('');
    console.log('cc-guard status');
    console.log('───────────────────────────────────');
    console.log(`  Status    : ${pid ? `running (PID ${pid})` : 'stopped'}`);
    console.log(`  Port      : ${config.port}`);
    console.log(`  Threshold : ${config.threshold.toLocaleString()} tokens`);
    console.log(`  Gate      : ${config.gate ? 'enabled' : 'disabled'}`);
    console.log(`  Config    : ${CONFIG_PATH}`);
    console.log('───────────────────────────────────');
    if (!pid) {
      console.log(`  Run: cc-guard start  or  cc-guard run -- claude`);
    } else {
      console.log(`  ANTHROPIC_BASE_URL=http://localhost:${config.port}`);
    }
    console.log('');
  });

// ── cc-guard run ──────────────────────────────────────────────────────────────
program
  .command('run [args...]')
  .description('Start proxy + run a command with ANTHROPIC_BASE_URL injected')
  .option('-p, --port <number>', 'Port override')
  .allowUnknownOption()
  .action(async (_args, opts) => {
    // commander collects everything after -- into args
    const rawArgs = process.argv.slice(process.argv.indexOf('run') + 1);
    const dashDash = rawArgs.indexOf('--');
    const cmdArgs = dashDash !== -1 ? rawArgs.slice(dashDash + 1) : rawArgs.filter(a => !a.startsWith('-'));

    if (cmdArgs.length === 0) {
      console.error('Usage: cc-guard run -- <command> [args...]');
      process.exit(1);
    }

    const config = loadConfig();
    const port = parseInt(opts.port) || config.port;

    // Start the proxy inline
    const server = createProxyServer(config);
    await new Promise((resolve, reject) => {
      server.listen(port, '127.0.0.1', () => {
        console.log(`cc-guard: proxy started on http://localhost:${port}`);
        resolve();
      });
      server.on('error', reject);
    });

    // When targeting the `claude` CLI:
    // Claude Pro (OAuth) routes requests through the desktop Claude.app via IPC,
    // bypassing ANTHROPIC_BASE_URL entirely. The --bare flag forces claude to use
    // ANTHROPIC_API_KEY directly and make HTTP calls we can intercept.
    const [cmd2, ...cmdRest] = cmdArgs;
    const isClaude = cmd2 === 'claude' || cmd2.endsWith('/claude');

    if (isClaude && !process.env.ANTHROPIC_API_KEY) {
      console.error('');
      console.error('cc-guard: ⚠  ANTHROPIC_API_KEY is not set.');
      console.error('');
      console.error('  Claude Pro (OAuth) routes API calls through the Claude.app desktop');
      console.error('  application via IPC — cc-guard cannot intercept that traffic.');
      console.error('');
      console.error('  To use cc-guard, set your Anthropic API key first:');
      console.error('    export ANTHROPIC_API_KEY=sk-ant-...');
      console.error('');
      console.error('  Get a key at: https://console.anthropic.com/settings/keys');
      console.error('');
      server.close();
      process.exit(1);
    }

    // Add --bare to claude so it uses ANTHROPIC_API_KEY directly (not OAuth/Claude.app)
    const finalArgs = isClaude ? ['--bare', ...cmdRest] : cmdRest;

    const child = spawn(cmd2, finalArgs, {
      stdio: 'inherit',
      env: {
        ...process.env,
        ANTHROPIC_BASE_URL: `http://localhost:${port}`,
      },
    });

    child.on('exit', (code) => {
      server.close();
      showSummary();
      process.exit(code ?? 0);
    });

    child.on('error', (err) => {
      console.error(`cc-guard: failed to start "${cmd2}": ${err.message}`);
      server.close();
      process.exit(1);
    });
  });

// ── cc-guard config ───────────────────────────────────────────────────────────
program
  .command('config')
  .description('Interactively configure cc-guard settings')
  .action(async () => {
    const config = loadConfig();
    const rl = createInterface({ input: process.stdin, output: process.stdout });

    const ask = (q, def) => new Promise((res) => rl.question(`${q} [${def}]: `, (a) => res(a.trim() || String(def))));

    console.log('\ncc-guard interactive config (press Enter to keep current value)\n');

    config.port = parseInt(await ask('Port', config.port));
    config.threshold = parseInt(await ask('Token threshold for gate prompt', config.threshold));
    config.gate = (await ask('Enable gate prompt when threshold exceeded? (true/false)', config.gate)) === 'true';
    config.showCostEstimate = (await ask('Show cost estimate? (true/false)', config.showCostEstimate)) === 'true';

    rl.close();
    saveConfig(config);
    console.log(`\nConfig saved to ${CONFIG_PATH}`);
  });

// ── cc-guard init ─────────────────────────────────────────────────────────────
program
  .command('init')
  .description('Create default ~/.cc-guard.json config file')
  .action(() => {
    const config = initConfig();
    console.log(`Config initialized at ${CONFIG_PATH}`);
    console.log(JSON.stringify(config, null, 2));
  });

program.parse();

// ── Helpers ───────────────────────────────────────────────────────────────────
function cleanup() {
  if (existsSync(PID_FILE)) {
    try { unlinkSync(PID_FILE); } catch {}
  }
}
