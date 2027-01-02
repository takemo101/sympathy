// config.json：ハブの URL・機械のキー・CLI の合言葉・登録プロジェクト。エージェントからは読めない（sandbox.ts）。

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { type Access, type AgentKind, isAgentKind, isName, LIMITS } from '../../shared/protocol.ts';
import { readOptional, writePrivate } from './files.ts';
import { field, listField, parseJson, textField } from './json.ts';

export interface Project {
  readonly name: string;
  readonly agent: AgentKind;
  readonly access: Access;
  /** 役割の説明（依頼先を選ぶための文。なければ空） */
  readonly description: string;
  /** 登録したフォルダの実パス */
  readonly path: string;
}

export interface ServiceToken {
  readonly id: string;
  readonly secret: string;
}

/** ヘッダーに載せる値。改行などで別のヘッダーを作らせない */
export const isTokenPart = (v: string): boolean => /^[A-Za-z0-9._-]{1,512}$/.test(v);

export interface Config {
  readonly hub: string | null;
  readonly key: string | null;
  /** Cloudflare Access のサービストークン（ハブが要求するときだけ） */
  readonly access: ServiceToken | null;
  /** 入れ替えの途中の次のキー。ハブで使えたら `key` にする */
  readonly nextKey: string | null;
  /** いまのキーを使い始めた時刻（ミリ秒） */
  readonly keyAt: number | null;
  /** CLI が常駐に話すときの合言葉 */
  readonly token: string;
  /** 管理者の鍵（F24）。持つ端末の CLI は、画面と同じ操作ができる */
  readonly adminKey: string | null;
  /** `claude setup-token` の長期トークン（claude を起こすときだけ渡す。ログ・状態に出さない） */
  readonly claudeToken: string | null;
  readonly projects: Project[];
}

/** サブプロトコルに入れられる文字だけ（ADR-0007） */
export const isKey = (v: string): boolean => /^[A-Za-z0-9_-]{1,256}$/.test(v);

const configFile = (home: string): string => join(home, 'config.json');

function parseProject(v: unknown): Project | null {
  const name = field(v, 'name');
  const agent = field(v, 'agent');
  const access = field(v, 'access');
  const path = textField(v, 'path');
  const description = textField(v, 'description');
  if (!isName(name) || !isAgentKind(agent) || (access !== 'read' && access !== 'write') || path === '') return null;
  if (description.length > LIMITS.description) return null;
  return { name, agent, access, description, path };
}

/** 設定していなければ null。壊れた値は、黙って「なし」にしない（ハブに断られる理由が分からなくなる） */
function parseAccess(v: unknown, file: string): ServiceToken | null {
  if (v === null || v === undefined) return null;
  const id = textField(v, 'id');
  const secret = textField(v, 'secret');
  if (!isTokenPart(id) || !isTokenPart(secret))
    throw new Error(`${file} の access の形が違います。直すか消してください`);
  return { id, secret };
}

/** まだ無ければ、合言葉だけを作った空の設定 */
export function loadConfig(home: string): Config {
  const text = readOptional(configFile(home));
  if (text === null)
    return {
      hub: null,
      key: null,
      access: null,
      nextKey: null,
      keyAt: null,
      token: randomBytes(32).toString('hex'),
      adminKey: null,
      claudeToken: null,
      projects: [],
    };
  const value = parseJson(text);
  const token = textField(value, 'token');
  const at = field(value, 'keyAt');
  const projects: Project[] = [];
  for (const item of listField(value, 'projects')) {
    const project = parseProject(item);
    if (project === null) throw new Error(`${configFile(home)} のプロジェクトの形が違います。直すか消してください`);
    projects.push(project);
  }
  if (token === '') throw new Error(`${configFile(home)} が壊れています。直すか消してください`);
  return {
    hub: textField(value, 'hub') || null,
    key: textField(value, 'key') || null,
    access: parseAccess(field(value, 'access'), configFile(home)),
    nextKey: textField(value, 'nextKey') || null,
    keyAt: typeof at === 'number' ? at : null,
    token,
    adminKey: textField(value, 'adminKey') || null,
    claudeToken: textField(value, 'claudeToken') || null,
    projects,
  };
}

export const findProject = (config: Config, name: string): Project | null =>
  config.projects.find((p) => p.name === name) ?? null;

export function saveConfig(home: string, config: Config): void {
  writePrivate(configFile(home), `${JSON.stringify(config, null, 2)}\n`);
}

/** ハブの URL を確かめる。平文は loopback だけ（N3） */
export function normalizeHubUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`ハブの URL の形が違います：${input}`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new Error('ハブの URL は https:// にしてください（http:// は localhost だけ）');
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '')
    throw new Error('ハブの URL には、認証情報・? ・# を含めないでください');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export const connectUrl = (hub: string): string => `${hub.replace(/^http/, 'ws')}/v1/connect`;
