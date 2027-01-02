// 参加する端末どうしの会話と、端末ごとの指示・権限・モデル、依頼の許可
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol.ts';
import { api, bodies, chatHelpers, next } from './chat-support.ts';
import { TestHub } from './support.ts';

let hub: TestHub;
beforeAll(async () => {
  hub = await TestHub.start();
});
afterAll(async () => {
  await hub.close();
});

const { room, say, open, live, allow } = chatHelpers(() => hub);

describe('端末どうしの会話（F15）', () => {
  it('許可がないセッションでは、send を断り、回答のメンションも届けない', async () => {
    const { a, b, app, lib, path } = await room();
    await say(path, app, 'ask lib');
    const delivered = await next(a.client);
    expect(delivered.talk).toEqual([]);
    const instruction = delivered.message;
    expect(await a.client.rejected('app', lib, 'question', instruction.id)).toBe('not_allowed');
    await a.client.done(instruction.id, true, `@${lib} どう思う`);
    await b.client.peers();
  });

  it('許可すると、回答の @ を参加者に依頼として届け、返信は話しかけた側に戻る', async () => {
    const { a, b, app, lib, path, id } = await room();
    const outsider = await hub.machine('ops');
    await allow(path);
    await say(path, app, 'ask lib');
    const delivered = await next(a.client);
    expect(delivered.talk).toEqual([lib]);
    const answer = `@${lib} 確認して。@${outsider.name}/ops も。\n> @${app} は引用`;
    await a.client.done(delivered.message.id, true, answer);

    const asked = await next(b.client);
    expect(asked.message).toMatchObject({ kind: 'request', from: app, body: answer, hop: 1, session: id });
    // 回答と届けた依頼は同じ本文なので、履歴には添えない
    expect(asked.history.map((h) => h.body)).toEqual(['ask lib']);
    expect(asked.talk).toEqual([app]);
    await outsider.client.peers();
    const said = bodies(await live(path));
    // 持ち主への回答と、届けた依頼は、1 つの発言。参加者でない相手は理由を出す
    expect(said.filter((body) => body.startsWith(`@${lib}`))).toHaveLength(1);
    expect(said.join('\n')).toContain(`${outsider.name}/ops：ワークスペースの参加者ではありません`);

    await b.client.done(asked.message.id, true, `@${app} 確認しました`);
    const reply = await a.client.delivered();
    expect(reply).toMatchObject({ kind: 'reply', from: lib, body: `@${app} 確認しました` });
    // 返信で届くので、同じ本文の依頼は重ねない
    await a.client.peers();
    await a.client.done(reply.id, true, 'おわり');
    await b.client.peers();
  });

  it('send で送った相手には、回答の @ を重ねて届けない', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'ask lib');
    const instruction = await a.client.delivered();
    await a.client.request('app', lib, 'question', instruction.id);
    await b.client.delivered();
    await a.client.done(instruction.id, true, `@${lib} に聞いています`);
    await b.client.peers();
  });

  it('返信へのメンションで続けても、受け渡しの段数の上限で止まり、理由が画面に出る', async () => {
    const { a, b, app, lib, path } = await room();
    await allow(path);
    await say(path, app, 'talk');
    let current = await a.client.delivered();
    for (let hop = 1; hop <= LIMITS.hop; hop++) {
      await a.client.done(current.id, true, `@${lib} ${hop}`);
      const asked = await b.client.delivered();
      expect(asked.hop).toBe(hop);
      await b.client.done(asked.id, true, 'ok');
      current = await a.client.delivered();
    }
    await a.client.done(current.id, true, `@${lib} もう一度`);
    await b.client.peers();
    expect(bodies(await live(path)).join('\n')).toContain(`受け渡しが上限（${LIMITS.hop} 段）を超えます`);
  });
});

describe('ワークスペースの端末の振る舞い（F16）', () => {
  it('指示・役割・権限を宛先ごとに配り、参加者を編集しても残る。CLI の依頼には付かない', async () => {
    const { a, b, app, lib, ws, path } = await room();
    const save = await hub.admin(`${api(ws)}/rules`, [
      ['common', '短く\r\n答える'],
      ['member', app],
      ['member', lib],
      [`role:${lib}`, 'レビューだけ'],
      ['readOnly', lib],
      ['attach', app],
    ]);
    expect(save.status).toBe(200);
    await hub.admin(`${api(ws)}/members`, [
      ['member', app],
      ['member', lib],
    ]);
    await say(path, app, 'one');
    expect((await next(a.client)).rules).toEqual({
      common: '短く\n答える',
      role: '',
      readOnly: false,
      attach: true,
      model: '',
      effort: '',
    });
    await say(path, lib, 'two');
    expect((await next(b.client)).rules).toEqual({
      common: '短く\n答える',
      role: 'レビューだけ',
      readOnly: true,
      attach: false,
      model: '',
      effort: '',
    });
    await a.client.request('@cli', lib, 'from cli');
    expect((await next(b.client)).rules).toBeNull();
  });
});

describe('モデルと思考の深さ（F17）', () => {
  it('端末の選択肢を画面に出し、セッションの指定がワークスペースの指定に勝つ', async () => {
    const { a, app, ws, path } = await room();
    a.client.send({
      type: 'options',
      project: 'app',
      options: {
        models: [
          { value: 'small', name: 'Small' },
          { value: 'large', name: 'Large' },
        ],
        efforts: [{ value: 'low', name: 'Low' }],
      },
    });
    await a.client.peers();
    expect((await open(path)).current?.options[app]?.models.map((m) => m.name)).toEqual(['Small', 'Large']);

    await hub.admin(`${api(ws)}/rules`, [
      ['member', app],
      ['attach', app],
      [`model:${app}`, 'small'],
      [`effort:${app}`, 'low'],
    ]);
    const asked = async () => {
      await say(path, app, 'go');
      const { message, rules } = await next(a.client);
      await a.client.done(message.id, true, 'ok');
      return [rules?.model, rules?.effort];
    };
    expect(await asked()).toEqual(['small', 'low']);
    await hub.admin(`${api(path)}/models`, [
      ['member', app],
      [`model:${app}`, 'large'],
      [`effort:${app}`, ''],
    ]);
    expect(await asked()).toEqual(['large', 'low']);
    await hub.admin(`${api(path)}/models`, [
      ['member', app],
      [`model:${app}`, ''],
      [`effort:${app}`, ''],
    ]);
    expect(await asked()).toEqual(['small', 'low']);
  });
});

describe('他の端末への依頼の許可', () => {
  it('許可のない端末は、CLI からもセッション外のエージェントからも、他の端末へ依頼できない', async () => {
    const thief = await hub.addMachine(false);
    const client = await hub.open(thief.key);
    await client.register(['own']);
    const other = await hub.machine('target');
    const target = `${other.name}/target`;

    expect(await client.rejected('@cli', target)).toBe('not_allowed');
    // 自分の端末への依頼はできる。それを起点にしても、他の端末へは送れない
    const local = await client.request('@cli', `${thief.name}/own`);
    await client.delivered();
    expect(await client.rejected('own', target, 'relay', local)).toBe('not_allowed');

    await hub.admin(`/admin/api/machines/${thief.name}/reach`, { reach: 'on' });
    await client.request('@cli', target);
    await client.request('own', target, 'relay', local);
  });
});
