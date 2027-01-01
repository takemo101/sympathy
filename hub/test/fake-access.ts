// Cloudflare Access の代役：公開鍵の配信元を手元に立て、通した要求に付くトークンを作る
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer } from 'node:http';

const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

export async function startFakeAccess() {
  const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = { ...signer.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ keys: [key] }));
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const team = `http://127.0.0.1:${address.port}`;

  return {
    team,
    /** 期限内の、正しい署名のトークン。`claims` で中身を、`by`・`alg` で署名を替える */
    token(claims: Record<string, unknown>, by: KeyObject = signer.privateKey, alg = 'RS256'): string {
      const body = { iss: team, exp: Math.floor(Date.now() / 1000) + 60, ...claims };
      const head = `${part({ alg, kid: 'k1' })}.${part(body)}`;
      return `${head}.${createSign('RSA-SHA256').update(head).sign(by).toString('base64url')}`;
    },
    close: () => server.close(),
  };
}
