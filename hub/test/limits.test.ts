// 依頼の上限は、send だけでなく、回答の @ の受け渡し（F15）にも効く
import { afterAll, beforeAll, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

it('連鎖の依頼が上限に達したら、回答の @ は届けず、理由を画面に出す', async () => {
  const a = await hub.machine('app');
  const b = await hub.machine('lib');
  const c = await hub.machine('ops');
  const app = `${a.name}/app`;
  const lib = `${b.name}/lib`;
  const ops = `${c.name}/ops`;
  const posted = async (path: string, form: Record<string, string>) =>
    ((await (await hub.admin(path, form)).json()) as { to: string }).to.replace('/admin/', '/admin/api/');
  const ws = await posted('/admin/api/chat', { name: 'ws' });
  await hub.admin(
    `${ws}/members`,
    [app, lib, ops].map((member): [string, string] => ['member', member]),
  );
  const path = await posted(ws, { title: 'topic' });
  await hub.admin(`${path}/talk`, { talk: 'on' });
  await hub.admin(path, { to: app, body: 'ask' });
  const instruction = await a.client.delivered();
  // 指示そのものが連鎖の 1 件目
  for (let i = 1; i < LIMITS.chain; i++) {
    await a.client.request('app', lib, `${i}`, instruction.id);
    await b.client.delivered();
  }

  await a.client.done(instruction.id, true, `@${ops} どう思う`);
  // 次が peers の応答なら、依頼は配られていない
  await c.client.peers();
  expect(await (await hub.admin(`${path}/live`)).text()).toContain(
    `${ops}：この指示から始まる依頼が、上限（${LIMITS.chain} 件）に達しました`,
  );
});
