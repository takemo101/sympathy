// エージェントが道具を使う前の確認（session/request_permission）への自動の答え（F9 の表）。
// rikai の app/src/server/acp/permission.ts を、人に聞かずに決める形にしたもの。
// エージェントの申告だけに頼らない：書き込みと秘密の読み取りは、OS の制限（sandbox.ts）でも止める。

import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isFields } from '../../../shared/json.ts';
import type { Access } from '../../../shared/protocol.ts';
import { field, listField, textField } from '../json.ts';
import { isReadCommand } from './command.ts';

/** 秘密らしいファイルの名前（`*` は名前の中の任意の文字。大文字小文字は区別しない）。OS の制限・Claude の設定も同じもの */
export const SECRET_GLOBS: readonly string[] = [
  '.env*',
  '*.env',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  'id_rsa*',
  'id_dsa*',
  'id_ecdsa*',
  'id_ed25519*',
  'credentials*',
  '.credentials*',
  'secret.*',
  'secrets.*',
  '.npmrc',
  '.netrc',
  '.pypirc',
];
/** 中のファイルがすべて秘密らしいフォルダ */
export const SECRET_DIR_NAMES: readonly string[] = ['.ssh', '.aws', '.gnupg'];

const SECRET_NAME = new RegExp(
  `^(?:${SECRET_GLOBS.map((g) => g.replace(/\./g, '\\.').replace(/\*/g, '.*')).join('|')})$`,
  'i',
);

/** 名前と、途中のフォルダ名だけを見る */
export function isSecretPath(file: string): boolean {
  const parts = file.split('/');
  return (
    SECRET_NAME.test(parts[parts.length - 1] ?? '') || parts.some((p) => SECRET_DIR_NAMES.includes(p.toLowerCase()))
  );
}

export interface ToolCall {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly name: string;
  readonly paths: readonly string[];
  readonly input: unknown;
  readonly meta: unknown;
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || (isFields(v) && Object.keys(v).length === 0);

/**
 * 届いた形を読む。同じ番号の前の知らせがあれば、無い欄はそれを使う
 * （題・入力があとから届くものや、確認に番号と種類しか入れないものがある）
 */
export function readToolCall(raw: unknown, known: Map<string, ToolCall>): ToolCall | null {
  const id = textField(raw, 'toolCallId');
  if (id === '') return null;
  const old = known.get(id);
  const paths: string[] = [];
  for (const location of listField(raw, 'locations')) {
    const path = textField(location, 'path');
    if (path !== '') paths.push(path);
  }
  const input = field(raw, 'rawInput');
  const meta = field(raw, '_meta');
  const call: ToolCall = {
    id,
    kind: textField(raw, 'kind') || (old?.kind ?? 'other'),
    title: textField(raw, 'title') || (old?.title ?? ''),
    name: textField(raw, 'name') || (old?.name ?? ''),
    paths: paths.length > 0 ? paths : (old?.paths ?? []),
    input: isEmpty(input) ? old?.input : input,
    meta: isEmpty(meta) ? old?.meta : meta,
  };
  known.set(id, call);
  return call;
}

/** フォルダの中を探すだけの道具（種類の search には、Web の検索も入る） */
const LOCAL_SEARCH: readonly string[] = ['grep', 'glob', 'list', 'ls', 'grep_search', 'find_by_name', 'list_dir'];
/** 入力の、場所の欄の名前（エージェントごとに違う） */
const PATH_KEYS: readonly string[] = ['path', 'file_path', 'filePath', 'AbsolutePath'];

/** 道具が別の場所に読み替えうる書き方：`~`・`@` で始まるもの、`..` を含むもの */
const isRewritten = (file: string): boolean => /^[~@]|(?:^|\/)\.\.(?:\/|$)/.test(file);

export interface PermissionRules {
  readonly access: Access;
  /** sympathy の MCP の道具か（エージェントが組んだ欄で見分ける） */
  readonly isSympathy: (call: ToolCall) => boolean;
  /** プロジェクトの外の秘密の場所（SYMPATHY_HOME） */
  readonly privateDir: string;
  /** このプロジェクトの受け取ったファイルの置き場（privateDir の下。読むだけは許す） */
  readonly inbox: string;
  /** プロジェクトの実パス */
  readonly root: string;
  /** ファイルもコマンドで読むエージェント（codex）：種類の申告ではなく、コマンドの形で決める */
  readonly readsByCommand: boolean;
}

function isWithin(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

/** プロジェクトの中の秘密でないものか、受け取ったファイル。実パスで見る（外を指すリンクを通さない） */
function isReadable(rules: PermissionRules, file: string): boolean {
  if (isRewritten(file)) return false;
  let real: string;
  try {
    real = realpathSync(resolve(rules.root, file));
  } catch {
    // 無い・たどれない
    return false;
  }
  // 受け取ったファイルは、このエージェントに渡されたものなので、名前を問わない
  if (isWithin(rules.inbox, real)) return true;
  return isWithin(rules.root, real) && !isSecretPath(relative(rules.root, real));
}

/** 読む場所。フォルダの検索で場所がなければ root。探す語が外を指す形なら、分からないので空 */
function targetsOf(call: ToolCall, inputPaths: readonly string[], search: boolean): readonly string[] {
  if (call.paths.length > 0) return [...call.paths, ...inputPaths];
  const pattern = textField(call.input, 'pattern');
  if (search && /^[/~]|(?:^|\/)\.\.(?:\/|$)/.test(pattern)) return [];
  if (inputPaths.length > 0) return inputPaths;
  return search ? ['.'] : [];
}

export function allows(call: ToolCall, rules: PermissionRules): boolean {
  if (rules.isSympathy(call)) return true;
  const inputPaths: string[] = [];
  for (const key of PATH_KEYS) {
    const path = textField(call.input, key);
    if (path !== '') inputPaths.push(path);
  }
  // コマンドで読むエージェントの読み取り専用は、下で形を確かめたものしか通らないので、種類の申告を問わない
  const reading = call.kind === 'read' || call.kind === 'search' || (rules.readsByCommand && rules.access === 'read');
  const secret = [...call.paths, ...inputPaths].some((p) => {
    const full = resolve(rules.root, p);
    if (reading && isWithin(rules.inbox, full)) return false;
    return isSecretPath(p) || isWithin(rules.privateDir, full);
  });
  if (secret) return false;
  if (call.kind === 'think' || rules.access === 'write') return true;
  if (rules.readsByCommand) return isReadCommand(call.input, (path) => isReadable(rules, path));
  const search = call.kind === 'search' && LOCAL_SEARCH.includes(call.name.toLowerCase());
  if (call.kind !== 'read' && !search) return false;
  const targets = targetsOf(call, inputPaths, search);
  return targets.length > 0 && targets.every((p) => isReadable(rules, p));
}

/**
 * 確認への答え（ACP の形）。「いつも許可」は選ばない。合う選択肢が無ければ取りやめ。
 * 断るときは、ターンを続けられる選択肢（codex の decline）があれば、打ち切る `cancel` より先に選ぶ
 */
export function outcomeOf(allow: boolean, options: unknown): unknown {
  const kind = allow ? 'allow_once' : 'reject_once';
  const matching = (Array.isArray(options) ? (options as readonly unknown[]) : [])
    .filter((option) => textField(option, 'kind') === kind)
    .map((option) => textField(option, 'optionId'))
    .filter((optionId) => optionId !== '');
  const optionId = matching.find((id) => id !== 'cancel') ?? matching[0];
  return optionId === undefined
    ? { outcome: { outcome: 'cancelled' } }
    : { outcome: { outcome: 'selected', optionId } };
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  execute: 'コマンドの実行',
  edit: 'ファイルの編集',
  delete: 'ファイルの削除',
  move: 'ファイルの移動',
  fetch: '外部の取得',
  read: 'ファイルの読み取り',
  search: '検索',
};

/** 失敗の理由に出す、道具の種類（中身は出さない） */
export const kindLabel = (call: ToolCall): string => KIND_LABELS[call.kind] ?? 'ほかの道具';
