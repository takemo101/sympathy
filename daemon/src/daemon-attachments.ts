// 添付の規則（常駐の側）：プロジェクトのファイルをハブに預ける。ファイルそのものの検査は attachments.ts。

import type { Fields } from '../../shared/json.ts';
import { LIMITS } from '../../shared/protocol.ts';
import { checkAttachment, readAttachment } from './attachments.ts';
import type { Config } from './config.ts';
import type { Turn } from './daemon-turn.ts';
import { type HubLogin, hubLogin, uploadFile } from './hub-http.ts';
import { IpcError } from './ipc.ts';
import { messageOf, textField } from './json.ts';

export interface Uploads {
  /** プロジェクトのファイルをハブに預けて、ID を返す。どれか 1 つでも添えられなければ、何も預けない */
  upload(project: string, root: string, paths: readonly string[]): Promise<string[]>;
  /** CLI と手元の MCP の添付。エージェントの添付と同じ規則：登録したプロジェクトの中のファイルだけ */
  attachFrom(body: Fields): (() => Promise<string[]>) | null;
  /** 処理中のメッセージの回答に、ファイルを 1 つ添える */
  attachToReply(name: string, turn: Turn, body: Fields): Promise<unknown>;
}

export interface UploadsDeps {
  readonly home: string;
  readonly config: () => Config;
  readonly currentTurn: (name: string) => Turn | null;
}

/** send の `files`：無いか、パスの並び */
export function filePaths(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new IpcError(400, 'files はパスの並びにしてください');
  const paths: string[] = [];
  for (const item of value as readonly unknown[]) {
    if (typeof item !== 'string' || item === '') throw new IpcError(400, 'files はパスの並びにしてください');
    paths.push(item);
  }
  if (paths.length > LIMITS.files) throw new IpcError(400, `添えるファイルは ${String(LIMITS.files)} 個までです`);
  return paths;
}

export function assertAttachable(turn: Turn): void {
  if (!turn.attach) throw new IpcError(403, 'このワークスペースでは、ファイルの添付が許可されていません');
}

/** ハブに預けて、ID を返す */
export async function deposit(
  login: HubLogin,
  project: string,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  try {
    return await uploadFile(login, project, name, bytes);
  } catch (e) {
    throw new IpcError(502, `ファイルをハブに預けられません（${name}）：${messageOf(e)}`);
  }
}

export function createUploads({ home, config, currentTurn }: UploadsDeps): Uploads {
  const upload = async (project: string, root: string, paths: readonly string[]): Promise<string[]> => {
    const found = paths.map((path) => checkAttachment(root, path));
    const ids: string[] = [];
    for (const { file, name } of found) {
      const bytes = await readAttachment(root, home, file);
      ids.push(await deposit(hubLogin(config()), project, name, bytes));
    }
    return ids;
  };

  return {
    upload,
    attachFrom(body) {
      const paths = filePaths(body.files);
      if (paths.length === 0) return null;
      const project = config().projects.find((p) => p.name === textField(body, 'project'));
      if (project === undefined) {
        throw new IpcError(400, 'ファイルを添えられるのは、登録したプロジェクトのフォルダの中からだけです');
      }
      return () => upload(project.name, project.path, paths);
    },
    async attachToReply(name, turn, body) {
      assertAttachable(turn);
      const path = textField(body, 'path');
      if (path === '') throw new IpcError(400, 'path がありません');
      if (turn.message.kind === 'reply' && turn.message.session === null)
        throw new IpcError(
          409,
          'この回答はどこにも送られないので、添えられません。渡すなら send の files を使ってください',
        );
      if (turn.files.length + turn.pending >= LIMITS.files)
        throw new IpcError(409, `添えるファイルは ${String(LIMITS.files)} 個までです`);
      turn.pending += 1;
      try {
        const ids = await upload(name, turn.root, [path]);
        // 預けている間に回答を送り終えた・取り消されたものには、添えられない
        if (currentTurn(name) !== turn) throw new IpcError(409, '回答はもう送り終えたので、添えられませんでした');
        for (const id of ids) turn.files.push(id);
      } finally {
        turn.pending -= 1;
      }
      return {};
    },
  };
}
