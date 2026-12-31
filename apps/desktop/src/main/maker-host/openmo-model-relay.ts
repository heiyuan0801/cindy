import { isOpenMoRequestId } from '../../shared/openmoBilling.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { OPENMO_ORIGIN } from '../../shared/openmo.js';

const endpoints = {
  openai: new Set(['/v1/responses', '/v1/responses/compact', '/v1/chat/completions']),
  anthropic: new Set(['/v1/messages', '/v1/messages/count_tokens']),
};

function authenticated(request: IncomingMessage, key: string): boolean {
  const headers = request.headersDistinct;
  const bearer = headers.authorization;
  const apiKey = headers['x-api-key'];
  const matches = (values: string[] | undefined, expected: string) => {
    if (!values) return true;
    if (values.length !== 1) return false;
    const value = Buffer.from(values[0]!);
    return value.length === expected.length && timingSafeEqual(value, Buffer.from(expected));
  };
  return !!(bearer || apiKey) && matches(bearer, 'Bearer ' + key) && matches(apiKey, key);
}

function fail(response: ServerResponse, status: number) {
  if (response.headersSent) return response.destroy();
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ error: { message: 'OpenMo model request failed', status } }));
}

export async function openOpenMoModelRelay(
  platform: keyof typeof endpoints,
  token: string,
  lifetime: AbortSignal,
  revoked: () => void,
) {
  const key = randomBytes(32).toString('base64url');
  let authority = '';
  async function forward(request: IncomingMessage, response: ServerResponse) {
    const path = request.url?.split('?', 1)[0] ?? '';
    if (!authority || request.headers.host !== authority || request.headersDistinct.host?.length !== 1 ||
        request.headers.origin !== undefined || request.headers.upgrade !== undefined ||
        request.method !== 'POST' || !endpoints[platform].has(path)) return fail(response, 403);
    if (lifetime.aborted || !authenticated(request, key)) return fail(response, 401);
    if (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity') {
      return fail(response, 415);
    }
    const controller = new AbortController();
    response.on('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, lifetime, AbortSignal.timeout(15 * 60_000)]);
    const headers = new Headers({ authorization: 'Bearer ' + token, 'content-type': 'application/json' });
    for (const name of ['accept', 'anthropic-version', 'anthropic-beta', 'openai-beta']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const init = {
      method: 'POST', headers, signal, redirect: 'error' as const, credentials: 'omit' as const,
      body: Readable.toWeb(request) as ReadableStream<Uint8Array>, duplex: 'half' as const,
    };
    const upstream = await fetch(OPENMO_ORIGIN + path, init);
    if (!upstream.ok || !upstream.body) {
      void upstream.body?.cancel().catch(() => undefined);
      fail(response, upstream.status >= 400 ? upstream.status : 502);
      if (upstream.status === 401) revoked();
      return;
    }
    const type = upstream.headers.get('content-type')?.split(';', 1)[0]?.toLowerCase().trim();
    if (type !== 'application/json' && type !== 'text/event-stream') {
      void upstream.body.cancel().catch(() => undefined);
      return fail(response, 502);
    }
    const id = upstream.headers.get('x-client-request-id');
    response.writeHead(upstream.status, { 'content-type': type, 'cache-control': 'no-store',
      ...(isOpenMoRequestId(id) && { 'x-client-request-id': id }) });
    const reader = upstream.body.getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!response.write(chunk.value)) await once(response, 'drain', { signal });
    }
    response.end();
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 120_000 }, (request, response) => {
    void forward(request, response).catch(() => fail(response, 502));
  });
  server.listen(0, '127.0.0.1');
  server.unref();
  await once(server, 'listening');
  const close = () => {
    authority = '';
    server.close();
    server.closeAllConnections();
  };
  const address = server.address();
  if (!address || typeof address === 'string' || lifetime.aborted) {
    close();
    return null;
  }
  authority = '127.0.0.1:' + address.port;
  lifetime.addEventListener('abort', close, { once: true });
  return { baseUrl: 'http://' + authority, key };
}
