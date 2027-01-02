// 常駐が残すもの：state.json（会話の ID）・started.json（始めたメッセージ）・log.jsonl（送受信の記録）。

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFields } from '../../shared/json.ts';
import type { Project } from './config.ts';
import { readOptional, writePrivate } from './files.ts';
import { field, messageOf, parseJson, textField } from './json.ts';

const stateFile = (home: string): string => join(home, 'state.json');
const recordFile = (home: string): string => join(home, 'log.jsonl');
const startedFile = (home: string): string => join(home, 'started.json');

/** 始めて、done-ok も cancel もまだのメッセージ。再起動のあとに配り直されても実行しない（F3） */
export function readStarted(home: string): Set<string> {
  const text = readOptional(startedFile(home));
  const ids = new Set<string>();
  if (text === null) return ids;
  const value = parseJson(text);
  // 読めないまま動くと二度実行しうるので、起こさない
  if (!Array.isArray(value)) throw new Error(`${startedFile(home)} が壊れています。確かめて消してください`);
  for (const id of value as readonly unknown[]) if (typeof id === 'string') ids.add(id);
  return ids;
}

export function writeStarted(home: string, ids: Set<string>): void {
  writePrivate(startedFile(home), JSON.stringify([...ids]));
}

/** state.json の `sessions`：会話の鍵（conversationKey）→ {agent, path, id} */
function readSessions(home: string): Record<string, unknown> {
  const text = readOptional(stateFile(home));
  if (text === null) return {};
  const sessions = field(parseJson(text), 'sessions');
  // 壊れていても会話を新しく始められるので、止めずに知らせる
  if (!isFields(sessions)) {
    console.error(`${stateFile(home)} が壊れているので、会話は新しく始めます`);
    return {};
  }
  return { ...sessions };
}

function writeSessions(home: string, sessions: Record<string, unknown>): void {
  writePrivate(stateFile(home), `${JSON.stringify({ sessions }, null, 2)}\n`);
}

/** 会話は (プロジェクト, セッション) ごと。名前に `/` は入らないので混ざらない。セッションなしはプロジェクト名だけ */
export const conversationKey = (project: string, session: string | null): string =>
  session === null ? project : `${project}/${session}`;

/** 続きから始める会話の ID。エージェントかフォルダが変わっていれば null */
export function savedSession(home: string, key: string, project: Project): string | null {
  const saved = field(readSessions(home), key);
  if (field(saved, 'agent') !== project.agent || field(saved, 'path') !== project.path) return null;
  return textField(saved, 'id') || null;
}

export function saveSession(home: string, key: string, project: Project, id: string): void {
  const sessions = readSessions(home);
  sessions[key] = { agent: project.agent, path: project.path, id };
  writeSessions(home, sessions);
}

export function forgetSession(home: string, key: string): void {
  const sessions = readSessions(home);
  delete sessions[key];
  writeSessions(home, sessions);
}

export interface RecordEntry {
  readonly event: 'recv' | 'send' | 'done';
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly kind: 'request' | 'reply';
  readonly ok: boolean;
  /** `@cli` 宛ての返信だけ（ここが届け先）。ほかの本文は残さない（N4） */
  readonly body?: string;
  /** `@cli` 宛ての返信に添えられたファイルの名前（CLI は取り寄せない） */
  readonly files?: readonly string[];
}

export function record(home: string, entry: RecordEntry): void {
  try {
    appendFileSync(recordFile(home), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, {
      mode: 0o600,
    });
  } catch (e) {
    // 記録できなくても配達は続ける
    console.error(`送受信の記録を書けません：${messageOf(e)}`);
  }
}

/** 新しい順ではなく、書いた順の末尾 count 件 */
export function readRecords(home: string, count: number): unknown[] {
  const text = readOptional(recordFile(home));
  if (text === null) return [];
  const lines = text.split('\n').filter((line) => line !== '');
  const out: unknown[] = [];
  for (const line of lines.slice(-count)) {
    const value = parseJson(line);
    if (value !== undefined) out.push(value);
  }
  return out;
}
