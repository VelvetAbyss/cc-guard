import { strict as assert } from 'assert';
import { createProxyServer } from '../src/proxy.js';
import { loadConfig } from '../src/config.js';
import { getPricing } from '../src/display.js';
import { getSession } from '../src/session.js';

// ── Pricing tests ─────────────────────────────────────────────────────────────
{
  const sonnet = getPricing('claude-sonnet-4-5');
  assert.equal(sonnet.input, 3, 'sonnet input pricing');
  assert.equal(sonnet.output, 15, 'sonnet output pricing');

  const opus = getPricing('claude-opus-4-5');
  assert.equal(opus.input, 15, 'opus input pricing');

  const haiku = getPricing('claude-haiku-4-5');
  assert.equal(haiku.input, 0.8, 'haiku input pricing');

  // Fallback for unknown model
  const unknown = getPricing('claude-mystery-model');
  assert.equal(unknown.input, 3, 'fallback input pricing');
  assert.equal(unknown.output, 15, 'fallback output pricing');

  console.log('✓ pricing table');
}

// ── Config defaults ───────────────────────────────────────────────────────────
{
  const config = loadConfig();
  assert.ok(typeof config.port === 'number', 'port is a number');
  assert.ok(typeof config.threshold === 'number', 'threshold is a number');
  assert.ok(typeof config.gate === 'boolean', 'gate is a boolean');
  console.log('✓ config defaults');
}

// ── Session initial state ─────────────────────────────────────────────────────
{
  const s = getSession();
  assert.equal(typeof s.calls, 'number', 'session.calls is a number');
  assert.equal(typeof s.inputTokens, 'number', 'session.inputTokens is a number');
  console.log('✓ session initial state');
}

// ── Proxy server creation ─────────────────────────────────────────────────────
{
  const config = loadConfig();
  const server = createProxyServer(config);
  assert.ok(server, 'proxy server created');
  console.log('✓ proxy server creation');
}

console.log('\nAll tests passed.');
