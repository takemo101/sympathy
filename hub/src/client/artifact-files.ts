// アプリが頼む、共有ファイル（F31）の一覧・読み取り・保存。ワークスペースは、ハブがこの画面のアーティファクトから
// 決める。保存は、この画面で内容を見せて本人が押すまで、何も送らない
import { isFileName, LIMITS } from '../../../shared/protocol.ts';
import { readable } from '../../../shared/text.ts';
import { confirm, part } from './artifact-actions.ts';
import { loginExpired } from './dom.ts';
import { uploadFile } from './upload.ts';

/** 確認の画面で中身を見せる、先頭の大きさ */
const PREVIEW_BYTES = 4096;
const EXPIRED = 'ログインの期限が切れました';

/** 枠からの要求。どの欄も非信頼 */
export interface FileRequest {
  readonly op?: unknown;
  readonly name?: unknown;
  readonly blob?: unknown;
  readonly base?: unknown;
}

/** 断られた理由は、投げる */
async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, redirect: 'manual' });
  if (loginExpired(response)) throw new Error(EXPIRED);
  if (!response.ok) {
    const answer = (await response.json()) as { message?: string } | null;
    throw new Error(answer?.message ?? '失敗しました');
  }
  return response;
}

/** 見えない文字は、消さずに番号で見せる（確かめた中身と、保存する中身を同じにする） */
const visible = (text: string): string =>
  text
    .replace(/\r\n/g, '\n')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[\u{E0100}-\u{E01EF}]/gu, (c) =>
      c === '\n' || c === '\t' ? c : `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`,
    );

/** テキストなら先頭。日本語の CSV は Shift_JIS もあるので、両方で読んでみる */
async function textStart(blob: Blob): Promise<{ text: string; encoding: string } | null> {
  const bytes = new Uint8Array(await blob.slice(0, PREVIEW_BYTES).arrayBuffer());
  if (bytes.includes(0)) return null;
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      // `stream`：先頭だけを切り出すので、末尾の文字が途中で切れていても読めたことにする
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: true });
      return { text: visible(text), encoding: encoding === 'utf-8' ? 'UTF-8' : 'Shift_JIS' };
    } catch {
      // この文字コードではない
    }
  }
  return null;
}

async function save(url: string, { name, blob, base }: FileRequest): Promise<{ version: number }> {
  const saved = typeof name === 'string' ? name.normalize('NFC') : '';
  // 確認の画面の名前が、見た目と違わないように、見えない文字も断る
  if (!isFileName(saved) || readable(saved) !== saved) {
    throw new Error('使えないファイル名です（区切り・制御文字・見えない文字・先頭の . を含められません）');
  }
  if (!(blob instanceof Blob)) throw new Error('保存する内容がありません');
  if (blob.size > LIMITS.file) throw new Error(`大きすぎます（${LIMITS.file / 1024 / 1024}MB まで）`);
  const from = base ?? null;
  if (from !== null && !(typeof from === 'number' && Number.isSafeInteger(from) && from > 0)) {
    throw new Error('base には、読んだ版の番号を指定してください');
  }
  const text = await textStart(blob);
  let version = 0;
  let failed = '保存は取り消されました';
  const done = await confirm(
    'artifact-file',
    (dialog) => {
      part(dialog, '[data-name]').textContent = saved;
      part(dialog, '[data-size]').textContent = `（${Math.ceil(blob.size / 1024).toLocaleString()} KB）`;
      part(dialog, '[data-version]').textContent =
        from === null ? '新しいファイルとして保存します' : `版 ${from} を元にした、新しい版として保存します`;
      part(dialog, '[data-note]').textContent =
        text === null
          ? 'テキストではないので、中身は表示できません'
          : `中身（${text.encoding} として表示${blob.size > PREVIEW_BYTES ? '・先頭だけ' : ''}）`;
      const preview = part<HTMLElement>(dialog, '[data-preview]');
      preview.textContent = text === null ? '' : text.text;
      preview.hidden = text === null;
    },
    async () => {
      try {
        const uploaded = await uploadFile(blob, saved);
        if (uploaded === null) throw new Error(EXPIRED);
        if ('error' in uploaded) throw new Error(uploaded.error);
        const response = await request(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: saved, file: uploaded.id, base: from }),
        });
        const answer: { version: number } = await response.json();
        version = answer.version;
      } catch (e) {
        // 確認の画面にも出る。閉じたら、アプリへ同じ理由を返す
        if (e instanceof Error) failed = e.message;
        throw e;
      }
    },
  );
  if (!done) throw new Error(failed);
  return { version };
}

/** `url` は、この画面のアーティファクトの共有ファイルの口 */
export function appFiles(url: string): (asked: FileRequest) => Promise<unknown> {
  return async (asked) => {
    if (asked.op === 'list') {
      const listed: { files: unknown } = await (await request(url)).json();
      return listed.files;
    }
    if (asked.op === 'save') return save(url, asked);
    if (asked.op !== 'read' || typeof asked.name !== 'string') throw new Error('要求の形が違います');
    const name = asked.name.normalize('NFC');
    const response = await request(`${url}/content?name=${encodeURIComponent(name)}`);
    const blob = await response.blob();
    return { name, version: Number(response.headers.get('X-Shared-Version')), type: blob.type, blob };
  };
}
