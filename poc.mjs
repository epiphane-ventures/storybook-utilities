// poc.mjs — minimal analytics middleware POC. Node 18+, no dependencies.
// Run:  GA_MEASUREMENT_ID=G-XXXX GA_API_SECRET=your-secret node poc.mjs
import http from 'node:http';

const PORT = 4000;
const EDGE_SECRET = process.env.EDGE_AUTH_SECRET || 'cf-shared-secret';
const ALLOWED = ['component_name', 'library_version', 'browser', 'os'];

const reply = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

http
  .createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/collect') return reply(res, 404, { error: 'not found' });

    // Reject anything not from Cloudflare. CF adds this shared secret; a direct
    // caller does not have it. This is the "only trust CF" check.
    if (req.headers['x-edge-auth'] !== EDGE_SECRET) return reply(res, 403, { error: 'edge auth failed' });

    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return reply(res, 400, { error: 'bad json' });
      }

      // Keep only allowed fields; drop the rest. Every allowed field must be a
      // non-empty string.
      const dropped = Object.keys(data).filter((k) => !ALLOWED.includes(k));
      const clean = {};
      for (const f of ALLOWED) {
        if (typeof data[f] !== 'string' || !data[f].trim()) return reply(res, 422, { error: 'invalid ' + f });
        clean[f] = data[f];
      }

      // host = the domain, taken from Origin, not from the client body. We never
      // read or forward the caller IP.
      const host = req.headers.origin ? new URL(req.headers.origin).hostname : 'unknown';
      const payload = { client_id: host, events: [{ name: 'vds_usage', params: { ...clean, host } }] };

      // Secret comes from the environment, never hardcoded, never logged.
      const url =
        'https://www.google-analytics.com/mp/collect' +
        `?measurement_id=${process.env.GA_MEASUREMENT_ID}&api_secret=${process.env.GA_API_SECRET}`;
      let ga = 'skipped';
      try {
        ga = (await fetch(url, { method: 'POST', body: JSON.stringify(payload) })).status;
      } catch {
        ga = 'error';
      }

      reply(res, 200, { forwarded: payload, dropped, ga });
    });
  })
  .listen(PORT, () => console.log('listening on http://localhost:' + PORT));