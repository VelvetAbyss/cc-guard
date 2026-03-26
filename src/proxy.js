import { createServer } from 'http';
import { request as httpsRequest } from 'https';
import { countTokens } from './counter.js';
import { displayAndMaybeGate } from './display.js';
import { addEstimate, addActual, getSession } from './session.js';

const ANTHROPIC_HOST = 'api.anthropic.com';

/**
 * Create and start the proxy server.
 * @param {object} config - Loaded cc-guard config
 * @returns {import('http').Server}
 */
export function createProxyServer(config) {
  const server = createServer(async (req, res) => {
    // Read the full request body
    const bodyChunks = [];
    for await (const chunk of req) {
      bodyChunks.push(chunk);
    }
    const rawBody = Buffer.concat(bodyChunks);

    // Only intercept POST /v1/messages
    if (req.method === 'POST' && req.url === '/v1/messages') {
      await handleMessagesRequest(req, res, rawBody, config);
    } else {
      // Pass-through all other requests unchanged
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
    // Can't parse body — just forward as-is
    forwardRequest(req, res, rawBody);
    return;
  }

  const apiKey = req.headers['x-api-key'] || '';
  const model = payload.model || 'unknown';

  // --- Step 1: Count tokens (free, doesn't consume quota) ---
  let inputTokens = 0;
  if (apiKey) {
    try {
      inputTokens = await countTokens(payload, apiKey);
    } catch (err) {
      console.error(chalk_safe(`cc-guard: count_tokens failed (${err.message}), continuing without estimate`));
    }
  } else {
    console.error('cc-guard: no x-api-key header found, skipping token count');
  }

  // --- Step 2: Display and optionally gate ---
  const session = getSession();
  const proceed = await displayAndMaybeGate({
    inputTokens,
    model,
    sessionCallCount: session.calls + 1,
    sessionTotalTokens: session.inputTokens + inputTokens,
    config,
  });

  // Record the estimate (even if blocked, we counted a call)
  addEstimate(inputTokens, model);

  if (!proceed) {
    // User said no — return a friendly error to Claude Code
    res.writeHead(499, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { type: 'user_blocked', message: 'Request blocked by cc-guard threshold gate.' } }));
    return;
  }

  // --- Step 3: Forward and track actual token usage ---
  await forwardAndTrack(req, res, rawBody, model);
}

/**
 * Forward a request to api.anthropic.com, streaming the response back in real time.
 * After the stream ends, parse actual token usage from the SSE buffer.
 */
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
      // Forward status and headers back to client immediately
      res.writeHead(proxyRes.statusCode, proxyRes.headers);

      const sseBuffer = [];
      let isStreaming = proxyRes.headers['content-type']?.includes('text/event-stream');

      proxyRes.on('data', (chunk) => {
        // Real-time passthrough — write immediately
        res.write(chunk);
        if (isStreaming) {
          sseBuffer.push(chunk);
        }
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

/**
 * Simple pass-through for non-messages endpoints.
 */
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

  if (rawBody.length > 0) {
    proxyReq.write(rawBody);
  }
  proxyReq.end();
}

/**
 * Build headers for the outgoing request to api.anthropic.com.
 * Replace the host header, keep everything else.
 */
function buildForwardHeaders(incomingHeaders) {
  const headers = { ...incomingHeaders };
  headers['host'] = ANTHROPIC_HOST;
  // Remove headers that cause issues with forwarded requests
  delete headers['connection'];
  delete headers['transfer-encoding'];
  return headers;
}

/**
 * Parse the SSE buffer for the message_delta event containing usage info,
 * then record actual token counts in the session.
 */
function parseAndRecordUsage(buffer, model) {
  const text = buffer.toString('utf8');
  const lines = text.split('\n');

  let lastUsage = null;

  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (data === '[DONE]') continue;

    try {
      const event = JSON.parse(data);
      // message_delta has usage.output_tokens
      if (event.type === 'message_delta' && event.usage) {
        lastUsage = { ...lastUsage, output: event.usage.output_tokens };
      }
      // message_start has message.usage with input_tokens
      if (event.type === 'message_start' && event.message?.usage) {
        lastUsage = { ...lastUsage, input: event.message.usage.input_tokens };
      }
    } catch {
      // Ignore unparseable lines
    }
  }

  if (lastUsage?.input !== undefined || lastUsage?.output !== undefined) {
    addActual(lastUsage.input || 0, lastUsage.output || 0, model);
  }
}

// Minimal safe chalk wrapper for cases where chalk import might not be available at this scope
function chalk_safe(msg) {
  return msg;
}
