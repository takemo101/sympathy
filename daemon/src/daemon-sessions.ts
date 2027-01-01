// エージェントの会話の持ち主：プロジェクトごとの開いている会話（使い回し・閉じる時機）と、
// モデルの選択肢（調べて、ハブに知らせる）。

import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { Activity, AgentKind, AgentOptions, ClientFrame } from '../../shared/protocol.ts';
import type { ModelOptions } from './acp/options.ts';
import { PROFILES } from './acp/profiles.ts';
import { AgentProblem, type AgentSession, openSession, type SessionSpec } from './acp/session.ts';
import { inboxDir } from './attachments.ts';
import type { Config, Project } from './config.ts';
import { selfCommand } from './files.ts';
import { messageOf } from './json.ts';
import { savedSession, saveSession } from './store.ts';

const IDLE_MS = 10 * 60 * 1000;

interface Catalog {
  readonly options: AgentOptions;
  readonly defaults: { readonly model: string; readonly effort: string };
}

/** 1 つのプロジェクトで開いている会話 */
interface Open {
  session: AgentSession | null;
  /** session が開いている会話の鍵（違うセッションのものは、起こし直して処理する） */
  conversation: string;
  /** session を起こしたときの登録（変わったら作り直す） */
  made: Project | null;
  /** session に指定したモデルと思考の深さ（変わったら作り直す） */
  chosen: string;
  /** いまの session の `sympathy mcp` に渡した合言葉 */
  token: string;
  idle: NodeJS.Timeout | undefined;
}

export interface Sessions {
  /** 会話の鍵・登録・指定が同じなら使い回し、違えば起こし直す */
  acquire(
    name: string,
    project: Project,
    key: string,
    wanted: { readonly model: string; readonly effort: string },
    onActivity: (activity: Activity) => void,
  ): AgentSession;
  current(name: string): AgentSession | null;
  close(name: string): void;
  /** 処理を始めるので、待ちの時間切れで閉じない */
  keep(name: string): void;
  /** 次がしばらく来なければ閉じる */
  closeLater(name: string): void;
  /** `agent` で起こした会話は使い回さない（処理中のものは、終わってから起こし直す） */
  retire(name: string, agent: AgentKind, busy: boolean): void;
  /** 合言葉を渡した会話のプロジェクト */
  ownerOf(token: string): string | null;
  sendOptions(project: Project): void;
  probe(): Promise<void>;
}

export interface SessionsDeps {
  readonly home: string;
  readonly socket: string;
  readonly config: () => Config;
  readonly welcomed: () => boolean;
  readonly sendHub: (frame: ClientFrame) => boolean;
}

export const sameProject = (a: Project, b: Project): boolean =>
  a.agent === b.agent && a.access === b.access && a.path === b.path;

export function createSessions({ home, socket, config, welcomed, sendHub }: SessionsDeps): Sessions {
  const opened = new Map<string, Open>();
  /** エージェントごとの選択肢と、新しい会話の既定値（起動のたびに取り直す） */
  const catalog = new Map<AgentKind, Catalog>();
  const probing = new Set<AgentKind>();

  const openOf = (name: string): Open => {
    const found = opened.get(name);
    if (found !== undefined) return found;
    const open: Open = { session: null, conversation: '', made: null, chosen: '', token: '', idle: undefined };
    opened.set(name, open);
    return open;
  };

  const close = (name: string): void => {
    const open = opened.get(name);
    if (open === undefined) return;
    clearTimeout(open.idle);
    open.session?.close();
    open.session = null;
    open.made = null;
    open.token = '';
  };

  const sendOptions = (project: Project): void => {
    const known = catalog.get(project.agent);
    if (known !== undefined) sendHub({ type: 'options', project: project.name, options: known.options });
  };

  const learn = (agent: AgentKind, found: ModelOptions, fresh: boolean): void => {
    const old = catalog.get(agent);
    const options = { models: found.model?.choices ?? [], efforts: found.effort?.choices ?? [] };
    const defaults = fresh
      ? { model: found.model?.current ?? '', effort: found.effort?.current ?? '' }
      : (old?.defaults ?? { model: '', effort: '' });
    const changed = old === undefined || JSON.stringify(old.options) !== JSON.stringify(options);
    catalog.set(agent, { options, defaults });
    if (changed && welcomed())
      for (const project of config().projects) if (project.agent === agent) sendOptions(project);
  };

  /** 登録したフォルダで、制限をかけてエージェントを起こす */
  const launch = (
    project: Project,
    options: Pick<SessionSpec, 'model' | 'effort' | 'previous' | 'onSession' | 'onActivity'>,
    token: string,
  ): AgentSession => {
    let real = '';
    try {
      real = realpathSync(project.path);
    } catch {
      // 下で断る
    }
    // 登録のあとでリンクに差し替えられたフォルダでは起こさない
    if (real !== project.path)
      throw new AgentProblem('登録したフォルダがないか、置き換わっています。sympathy add で登録し直してください');
    const profile = PROFILES.find((p) => p.id === project.agent);
    if (profile === undefined) throw new AgentProblem(`知らないエージェントです：${project.agent}`);
    const self = selfCommand();
    return openSession({
      profile,
      project: project.name,
      root: project.path,
      access: project.access,
      privateDir: home,
      inbox: inboxDir(home, project.name),
      mcp: {
        command: self[0] ?? '',
        args: [...self.slice(1), 'mcp'],
        env: [
          { name: 'SYMPATHY_SOCKET', value: socket },
          { name: 'SYMPATHY_TOKEN', value: token },
        ],
      },
      claudeToken: config().claudeToken,
      defaults: catalog.get(project.agent)?.defaults ?? { model: '', effort: '' },
      onOptions: (found, fresh) => learn(project.agent, found, fresh),
      ...options,
    });
  };

  /** 画面で選べるように、まだ分からないエージェントの選択肢を調べる（会話を開くだけで、モデルは呼ばない） */
  const probe = async (): Promise<void> => {
    if (process.env.SYMPATHY_NO_PROBE === '1') return;
    for (const registered of config().projects) {
      const { agent } = registered;
      if (catalog.has(agent) || probing.has(agent)) continue;
      probing.add(agent);
      let session: AgentSession | null = null;
      try {
        session = launch(
          { ...registered, access: 'read' },
          { model: '', effort: '', previous: null, onSession: () => {}, onActivity: () => {} },
          randomBytes(32).toString('hex'),
        );
        await session.opened();
      } catch (e) {
        console.error(`${agent} のモデルの選択肢を調べられません：${messageOf(e)}`);
      } finally {
        session?.close();
        probing.delete(agent);
      }
    }
  };

  return {
    acquire(name, project, key, wanted, onActivity) {
      const open = openOf(name);
      const chosen = `${wanted.model}\n${wanted.effort}`;
      if (
        open.session?.alive &&
        open.conversation === key &&
        open.made !== null &&
        sameProject(open.made, project) &&
        open.chosen === chosen
      )
        return open.session;
      close(name);
      const token = randomBytes(32).toString('hex');
      const session = launch(
        project,
        {
          model: wanted.model,
          effort: wanted.effort,
          previous: savedSession(home, key, project),
          onSession: (id) => saveSession(home, key, project, id),
          onActivity,
        },
        token,
      );
      open.session = session;
      open.conversation = key;
      open.made = project;
      open.chosen = chosen;
      open.token = token;
      return session;
    },
    current: (name) => opened.get(name)?.session ?? null,
    close,
    keep(name) {
      clearTimeout(opened.get(name)?.idle);
    },
    closeLater(name) {
      openOf(name).idle = setTimeout(() => close(name), IDLE_MS);
    },
    retire(name, agent, busy) {
      const open = opened.get(name);
      if (open?.made?.agent !== agent) return;
      if (busy) open.made = null;
      else close(name);
    },
    ownerOf(token) {
      for (const [name, open] of opened) if (open.token === token) return name;
      return null;
    },
    sendOptions,
    probe,
  };
}
