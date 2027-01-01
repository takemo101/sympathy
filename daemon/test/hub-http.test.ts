// ハブの HTTP の応えの読み方（偽のハブで、ログイン画面などの JSON でない応えを返す）。

import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { hubJson } from '../src/hub-http.ts';

describe('hubJson', () => {
  let server: Server;
  afterEach(() => {
    server.close();
  });

  it('fails on a successful answer that is not JSON instead of reading it as empty', async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!doctype html><title>Sign in</title>');
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const hub = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    await expect(hubJson({ hub, key: 'k', access: null }, 'GET', '/v1/inbox', null)).rejects.toThrow(
      'JSON ではありません',
    );
  });
});
