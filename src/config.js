import { readFileSync, writeFileSync, existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const CONFIG_PATH = join(homedir(), '.cc-guard.json');

const DEFAULTS = {
  port: 4999,
  threshold: 50000,
  gate: true,
  showCostEstimate: true,
  pricing: {},
};

export function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    return { ...DEFAULTS };
  }
  try {
    const raw = readFileSync(CONFIG_PATH, 'utf8');
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    console.error('Warning: could not parse ~/.cc-guard.json, using defaults');
    return { ...DEFAULTS };
  }
}

export function saveConfig(config) {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', 'utf8');
}

export function initConfig() {
  if (existsSync(CONFIG_PATH)) {
    const existing = loadConfig();
    return existing;
  }
  saveConfig(DEFAULTS);
  return { ...DEFAULTS };
}

export { CONFIG_PATH, DEFAULTS };
