import { createServer } from 'http';
import { request as httpsRequest } from 'https';
import { appendFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { countTokens } from './counter.js';
import { showConfirmDialog } from './display.js';
import { addEstimate, addActual, estimateOutputTokens, getSession } from './session.js';

const LOG_FILE = join(homedir(), '.cc-guard.log');
function appendLog(line) {
  try { appendFileSync(LOG_FILE, line + '\n', 'utf8'); } catch { /* non-fatal */ }
}

const ANTHROPIC_HOST = 'api.anthropic.com';

export function createProxyServer(config) {
  const server = createServer(async (req, res) => {
    const bodyChunks = [];
    for await (const chunk of req) {
      bodyChunks.push(chunk);
    }
    const rawBody = Buffer.concat(bodyChunks);

    // Log every incoming request so we can verify traffic is reaching the proxy
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
    appendLog(`[${ts}] → ${req.method} ${req.url}`);

    if (req.method === 'POST' && req.url === '/v1/messages') {
      await handleMessagesRequest(req, res, rawBody, config);
    } else {
      forwardRequest(req, res, rawBody);
    }
  });

  server.on('error', (err) => {
    console.error(`cc-guard proxy error: ${err.message}`);
  });

  return server;
}

async function handleMessagesRequest(req, res, rawBody, config) {
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    forwardRequest(req, res, rawBody);
    return;
  }

  const apiKey = req.headers['x-api-key'] || '';
  const model = payload.model || 'unknown';
  const maxTokens = payload.max_tokens || 0;

  // --- Step 1: Get exact input token count (free API, no quota consumed) ---
  let inputTokens = 0;
  if (apiKey) {
    try {
      inputTokens = await countTokens(payload, apiKey);
    } catch (err) {
      console.error(`cc-guard: count_tokens failed (${err.message}), showing 0`);
    }
  } else {
    console.error('cc-guard: no x-api-key header, skipping token count');
  }

  // --- Step 2: Estimate output tokens from session history ---
  const estOutputTokens = estimateOutputTokens(maxTokens);
  const session = getSession();

  // --- Step 3: Always show blocking confirm dialog ---
  // User reviews token info and clicks 发送 or 取消
  const proceed = await showConfirmDialog({
    inputTokens,
    estOutputTokens,
    maxTokens,
    model,
    callNumber: session.calls + 1,
    sessionInputTotal: session.inputTokens + inputTokens,
    config,
  });

  addEstimate(inputTokens, model);

  if (!proceed) {
    res.writeHead(499, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { type: 'user_cancelled', message: 'Cancelled by user in cc-guard preview.' } }));
    return;
  }

  // --- Step 4: Forward to Anthropic and stream response back in real time ---
  await forwardAndTrack(req, res, rawBody, model);
}

function forwardAndTrack(req, res, rawBody, model) {
  return new Promise((resolve) => {
    const outHeaders = buildForwardHeaders(req.headers);
    const options = {
      hostname: ANTHROPIC_HOST,
      path: req.url,
      method: req.method,
      headers: outHeaders,
    };

    const proxyReq = httpsRequest(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);

      const sseBuffer = [];
      const isStreaming = proxyRes.headers['content-type']?.includes('text/event-stream');

      proxyRes.on('data', (chunk) => {
        res.write(chunk);  // real-time passthrough, no buffering
        if (isStreaming) sseBuffer.push(chunk);
      });

      proxyRes.on('end', () => {
        res.end();
        if (isStreaming && sseBuffer.length > 0) {
          parseAndRecordUsage(Buffer.concat(sseBuffer), model);
        }
        resolve();
      });

      proxyRes.on('error', (err) => {
        console.error(`cc-guard: upstream response error: ${err.message}`);
        res.end();
        resolve();
      });
    });

    proxyReq.on('error', (err) => {
      console.error(`cc-guard: upstream request error: ${err.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { type: 'proxy_error', message: err.message } }));
      }
      resolve();
    });

    proxyReq.write(rawBody);
    proxyReq.end();
  });
}

function forwardRequest(req, res, rawBody) {
  const outHeaders = buildForwardHeaders(req.headers);
  const options = {
    hostname: ANTHROPIC_HOST,
    path: req.url,
    method: req.method,
    headers: outHeaders,
  };

  const proxyReq = httpsRequest(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.pipe(res);
  });

  proxyReq.on('error', (err) => {
    console.error(`cc-guard: passthrough error: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'proxy_error', message: err.message } }));
    }
  });

  if (rawBody.length > 0) proxyReq.write(rawBody);
  proxyReq.end();
}

function buildForwardHeaders(incomingHeaders) {
  const headers = { ...incomingHeaders };
  headers['host'] = ANTHROPIC_HOST;
  delete headers['connection'];
  delete headers['transfer-encoding'];
  return headers;
}

function parseAndRecordUsage(buffer, model) {
  const lines = buffer.toString('utf8').split('\n');
  let lastUsage = null;

  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (data === '[DONE]') continue;
    try {
      const event = JSON.parse(data);
      if (event.type === 'message_delta' && event.usage) {
        lastUsage = { ...lastUsage, output: event.usage.output_tokens };
      }
      if (event.type === 'message_start' && event.message?.usage) {
        lastUsage = { ...lastUsage, input: event.message.usage.input_tokens };
      }
    } catch { /* skip unparseable lines */ }
  }

  if (lastUsage?.input !== undefined || lastUsage?.output !== undefined) {
    addActual(lastUsage.input || 0, lastUsage.output || 0, model);
  }
}
