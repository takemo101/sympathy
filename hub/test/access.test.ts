// サービストークン方式（F18）：Access の署名の検証。公開鍵の配信元は、手元に立てる
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEY_PREFIX, SUBPROTOCOL } from '../../shared/protocol.ts';
import { startFakeAccess } from './fake-access.ts';
import { ADMIN_TOKEN, TestHub } from './support.ts';

const AUDIENCE = 'aud-of-the-machine-app';
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

let access: Awaited<ReturnType<typeof startFakeAccess>>;
let hub: TestHub;

beforeAll(async () => {
  access = await startFakeAccess();
  hub = await TestHub.start(ADMIN_TOKEN, { ACCESS_TEAM_DOMAIN: access.team, ACCESS_AUD: AUDIENCE });
});
afterAll(async () => {
  await hub.close();
  access.close();
});

/** Access が、通した要求に付けるトークン */
const token = (claims: Record<string, unknown> = {}, by?: typeof stranger.privateKey, alg?: string): string =>
  access.token({ aud: [AUDIENCE], ...claims }, by, alg);

const header = (value: string) => ({ 'Cf-Access-Jwt-Assertion': value });

async function connects(key: string, headers: Record<string, string>): Promise<boolean> {
  const client = hub.connect([SUBPROTOCOL, `${KEY_PREFIX}${key}`], headers);
  return client.opened.then(
    () => true,
    () => false,
  );
}

describe('Access のサービストークンを要求するハブ', () => {
  it('署名・宛先・期限の正しいトークンと機械のキーの両方がそろった接続だけを受ける', async () => {
    const { key } = await hub.addMachine();
    expect(await connects(key, header(token()))).toBe(true);
    expect(await connects('wrong-key', header(token()))).toBe(false);
    expect(await connects(key, {})).toBe(false);
    expect(await connects(key, header(token({ aud: ['another-app'] })))).toBe(false);
    expect(await connects(key, header(token({ iss: 'https://other.example' })))).toBe(false);
    expect(await connects(key, header(token({ exp: Math.floor(Date.now() / 1000) - 1 })))).toBe(false);
    expect(await connects(key, header(token({}, stranger.privateKey)))).toBe(false);
    expect(await connects(key, header(token({}, undefined, 'none')))).toBe(false);

    const file = (headers: Record<string, string>) =>
      fetch(`${hub.origin}/v1/files/none`, { headers: { Authorization: `Bearer ${key}`, ...headers } });
    expect((await file({})).status).toBe(401);
    expect((await file(header(token()))).status).toBe(404);
  });

  it('管理画面はこれまでどおりで、要求していることを表示する', async () => {
    expect(await (await hub.admin('/admin/api')).json()).toMatchObject({ access: true });
  });
});
