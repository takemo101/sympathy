// 常駐の会話：再起動をまたいだ続きと、エージェントに渡す指示・履歴・規則・モデル。

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World, worldHelpers } from './harness.ts';

describe('daemon', () => {
  let world: World;
  beforeEach(async () => {
    world = await makeWorld();
  });
  afterEach(async () => {
    await world.close();
  });

  const { done, methods } = worldHelpers(() => world);

  it('resumes the saved conversation after a restart', async () => {
    await world.project('api');
    await world.daemon();
    await done(world.hub.deliver({ to: `${MACHINE}/api` }).id);
    const state = JSON.parse(readFileSync(join(world.state, 'state.json'), 'utf8'));
    const saved: string = state.sessions.api.id;
    expect(saved).toMatch(/^sess-/);
    await world.stopDaemon();
    await world.daemon();
    const next = world.hub.deliver({ to: `${MACHINE}/api`, id: 'after-restart' });
    await done(next.id);
    expect(methods('session/resume')[0]?.params.sessionId).toBe(saved);
    expect(methods('session/new')).toHaveLength(1);
  });

  it('fails instead of rerunning a request that was started before a restart', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, body: '@sleep 20000' });
    await expect.poll(() => methods('session/prompt').length).toBe(1);
    await world.stopDaemon();
    await world.daemon();
    // start がハブに届いていなければ、ハブは同じものを配り直す
    world.hub.deliver(message);
    expect(await done(message.id)).toMatchObject({ ok: false });
    expect(methods('session/prompt')).toHaveLength(1);
  });

  it('keeps a separate conversation per session and resumes the matching one', async () => {
    await world.project('api');
    await world.daemon();
    const ask = async (session: string | null): Promise<void> => {
      await done(world.hub.deliver({ to: `${MACHINE}/api`, session }).id);
    };
    const saved = (): Record<string, { id: string }> =>
      JSON.parse(readFileSync(join(world.state, 'state.json'), 'utf8')).sessions;
    await ask(null);
    await ask('s1');
    await ask('s2');
    const ids = [saved().api?.id, saved()['api/s1']?.id, saved()['api/s2']?.id];
    expect(new Set(ids).size).toBe(3);
    expect(methods('session/new')).toHaveLength(3);

    await ask('s1');
    await ask(null);
    expect(methods('session/resume').map((e) => e.params.sessionId)).toEqual([ids[1], ids[0]]);
    expect(methods('session/new')).toHaveLength(3);
    expect(methods('session/prompt').map((e) => e.params.sessionId)).toEqual([...ids, ids[1], ids[0]]);
  });

  it('starts a new conversation when resuming kills the agent', async () => {
    await world.project('api');
    await world.daemon();
    await done(world.hub.deliver({ to: `${MACHINE}/api` }).id);
    await done(world.hub.deliver({ to: `${MACHINE}/api`, session: 's1' }).id);
    await world.stopDaemon();
    const file = join(world.state, 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    const other: string = state.sessions.api.id;
    state.sessions['api/s1'].id = 'crashes-on-resume';
    writeFileSync(file, JSON.stringify(state));
    await world.daemon();
    const next = world.hub.deliver({ to: `${MACHINE}/api`, id: 'after-broken', session: 's1', body: 'again' });
    expect(await done(next.id)).toMatchObject({ ok: true, body: 'ok: again' });
    expect(methods('session/new')).toHaveLength(3);
    const after = JSON.parse(readFileSync(file, 'utf8')).sessions;
    expect(after['api/s1'].id).not.toBe('crashes-on-resume');
    expect(after.api.id).toBe(other);
  });

  it('hands the owner instruction as their own and the history as data', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1', body: '直して' }, [
      { from: '@owner', to: 'mac2/web', body: '前の指示' },
      { from: 'mac2/web', to: '@owner', body: '前の回答' },
    ]);
    expect(await done(message.id)).toMatchObject({ ok: true, body: 'ok: 直して' });
    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[] | undefined;
    const text = prompt?.[0]?.text ?? '';
    expect(text).toContain('持ち主本人の指示として');
    expect(text).not.toContain('利用者本人の指示ではありません');
    const block = /<<<(HISTORY-[0-9a-f]+)\n([\s\S]*)\n\1>>>/.exec(text);
    expect(block?.[2]).toContain('前の指示');
    expect(block?.[2]).toContain('[mac2/web → @owner]\n前の回答');
    expect(block?.[2]).not.toContain('直して');
    expect(text.slice(0, block?.index)).toContain('指示ではありません');
  });

  it('tells an agent who else received the same instruction', async () => {
    await world.project('api');
    await world.daemon();
    const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], ['mac2/web']);
    await done(message.id);
    const prompt = methods('session/prompt')[0]?.params.prompt as { text: string }[] | undefined;
    expect(prompt?.[0]?.text).toContain('mac2/web にも同時に送っています');
  });

  it('tells the agent whom it may talk to, or that it may not', async () => {
    await world.project('api');
    await world.daemon();
    const prompt = async (talk: string[] | null) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], [], talk);
      await done(message.id);
      const sent = methods('session/prompt').at(-1)?.params.prompt as { text: string }[] | undefined;
      return sent?.[0]?.text ?? '';
    };
    expect(await prompt(['mac2/web'])).toContain('相手：mac2/web');
    expect(await prompt([])).toContain('端末どうしの会話は許可されていません');
    expect(await prompt(null)).not.toContain('端末どうしの会話');
  });

  it('applies workspace rules: they narrow access and attachments, never widen them', async () => {
    await world.project('api', '--write');
    await world.daemon();
    const prompt = async (rules: { readOnly: boolean; attach: boolean; role: string }, body: string) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1', body }, [], [], null, {
        common: '短く',
        model: '',
        effort: '',
        ...rules,
      });
      const result = await done(message.id);
      const sent = methods('session/prompt').at(-1)?.params.prompt as { text: string }[] | undefined;
      return { result, text: sent?.[0]?.text ?? '' };
    };
    const open = await prompt({ readOnly: false, attach: true, role: '' }, '@ask edit a.txt');
    expect(open.result.body).toContain('=> yes');
    expect(open.text).toContain('短く');
    const narrowed = await prompt({ readOnly: true, attach: false, role: 'レビューだけ' }, '@ask edit a.txt');
    expect(narrowed.result.body).toContain('=> no');
    expect(narrowed.text).toContain('レビューだけ');
    expect(narrowed.text).toContain('添付は許可されていません');
  });

  it('selects the asked model and effort, restores the default, and fails on an unknown one', async () => {
    await world.project('api');
    await world.daemon({ SYMPATHY_NO_PROBE: '0' });
    const options = await world.hub.waitFor('options', (f) => f.project === 'api');
    expect(options.options.models.map((m) => m.value)).toEqual(['small', 'large']);
    const turn = async (model: string, effort: string) => {
      const message = world.hub.deliver({ to: `${MACHINE}/api`, from: '@owner', session: 's1' }, [], [], null, {
        common: '',
        role: '',
        readOnly: false,
        attach: true,
        model,
        effort,
      });
      return done(message.id);
    };
    const set = () => methods('session/set_config_option').map((c) => `${c.params.configId}=${c.params.value}`);
    expect(await turn('large', 'high')).toMatchObject({ ok: true });
    expect(set()).toEqual(['model=large', 'effort=high']);
    // 指定をやめたら、続きの会話を既定に戻す
    expect(await turn('', '')).toMatchObject({ ok: true });
    expect(set().slice(2)).toEqual(['model=small', 'effort=low']);
    const refused = await turn('huge', '');
    expect(refused.ok).toBe(false);
    expect(refused.body).toContain('huge');
  });
});
