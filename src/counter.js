import { request as httpsRequest } from 'https';

/**
 * Call Anthropic's /v1/messages/count_tokens endpoint.
 * This endpoint is free — it does not consume quota.
 *
 * @param {object} payload - The original /v1/messages request body
 * @param {string} apiKey  - The Anthropic API key from request headers
 * @returns {Promise<number>} The input_tokens count
 */
export function countTokens(payload, apiKey) {
  return new Promise((resolve, reject) => {
    // count_tokens does not accept a `stream` field
    const countPayload = { ...payload };
    delete countPayload.stream;

    const body = JSON.stringify(countPayload);

    const options = {
      hostname: 'api.anthropic.com',
      path: '/v1/messages/count_tokens',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
    };

    const req = httpsRequest(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.input_tokens !== undefined) {
            resolve(parsed.input_tokens);
          } else {
            reject(new Error(`count_tokens returned unexpected response: ${data}`));
          }
        } catch (err) {
          reject(new Error(`Failed to parse count_tokens response: ${err.message}`));
        }
      });
    });

    req.on('error', (err) => {
      reject(new Error(`count_tokens request failed: ${err.message}`));
    });

    req.setTimeout(10000, () => {
      req.destroy(new Error('count_tokens request timed out'));
    });

    req.write(body);
    req.end();
  });
}
