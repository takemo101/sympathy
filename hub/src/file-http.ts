// ファイルの受け取りと配信（docs/protocol.md「ファイル（HTTP）」）。本文は溜めずに、R2 との間で流す。
// 呼び出し元が、送り手（機械のキーか、管理画面のログイン）を確かめてから呼ぶ
import { FILE_SIZE, STORAGE_SIZE } from '../../shared/limit-text.ts';
import { type Address, CLI_PROJECT, isFileName, isName, LIMITS } from '../../shared/protocol.ts';
import { type Env, hubOf } from './env.ts';
import { previewKind } from './files.ts';
import { FILE_NAME_ERROR, machineOf, unauthorized } from './http-common.ts';

/**
 * 配るファイルは何も実行させない（スクリプトは許さない）。画像・映像・音声を、直に開いて見られる分だけ許す。
 * `allow-same-origin` がないと、直に開いた映像の読み込みに Cookie が付かない
 */
const FILE_CSP =
  "default-src 'none'; img-src 'self'; media-src 'self'; sandbox allow-same-origin; frame-ancestors 'none'";

/**
 * PDF をブラウザの表示で開くときだけの守り（モーダルの中にも並べるので、同じオリジンの枠は許す）。`sandbox` を付けると、内蔵の PDF の表示が動かない。
 * 種類は `application/pdf` のまま `nosniff` で配るので、HTML としては実行されない
 */
const PDF_CSP = "default-src 'none'; frame-ancestors 'self'";

const fail = (status: number, error: string, message: string): Response =>
  Response.json({ error, message }, { status });

const notFound = () => fail(404, 'not_found', 'ファイルは削除されたか、存在しません');

/** 本文がファイルそのものの POST を保管する。先に使用量を予約し、保存に失敗したら戻す */
export async function receiveFile(env: Env, request: Request, uploader: Address, person = ''): Promise<Response> {
  // macOS のファイル名は、濁点が分かれた形（NFD）で届くことがある。打った名前と一致するように揃える
  const name = new URL(request.url).searchParams.get('name')?.normalize('NFC') ?? null;
  if (!isFileName(name)) return fail(400, 'bad_frame', FILE_NAME_ERROR);
  const length = request.headers.get('Content-Length');
  if (length === null) return fail(411, 'length_required', 'Content-Length が必要です');
  const size = Number(length);
  if (!Number.isSafeInteger(size) || size < 0) return fail(400, 'bad_frame', 'Content-Length が正しくありません');
  if (size > LIMITS.file) {
    return fail(413, 'too_large', `ファイルが大きすぎます（1 つ ${FILE_SIZE} まで）`);
  }

  const hub = hubOf(env);
  const file = await hub.reserveFile(uploader, name, size, person);
  if (file === 'unknown_project') {
    return fail(400, 'unknown_project', `送り主のプロジェクト ${uploader.project} は、ハブに登録されていません`);
  }
  if (file === 'storage_full') {
    return fail(
      507,
      'storage_full',
      `保管の上限（${STORAGE_SIZE}）を超えるため、保存できません。ハブの画面でファイルを消してください`,
    );
  }
  let stored = false;
  try {
    const object = await env.FILES.put(file.id, request.body ?? new Uint8Array());
    stored = object?.size === size && (await hub.commitFile(file.id));
  } finally {
    if (!stored) {
      await env.FILES.delete(file.id);
      await hub.releaseFile(file.id);
    }
  }
  return stored
    ? Response.json(file, { status: 201 })
    : fail(400, 'bad_frame', 'ファイルを保存できませんでした。もう一度送ってください');
}

export async function uploadFromMachine(env: Env, request: Request): Promise<Response> {
  const machine = await machineOf(env, request);
  if (machine === null) return unauthorized();
  const project = new URL(request.url).searchParams.get('project');
  if (project === null || (project !== CLI_PROJECT && !isName(project))) {
    return fail(400, 'unknown_project', 'project に、登録名か @cli を指定してください');
  }
  return receiveFile(env, request, { machine, project });
}

export async function downloadByMachine(env: Env, request: Request, id: string): Promise<Response> {
  const machine = await machineOf(env, request);
  if (machine === null) return unauthorized();
  // ID を覚えていても、参加していないワークスペースのファイルは渡さない
  return (await hubOf(env).mayFetch(machine, id)) ? serveFile(env, request, id) : notFound();
}

/** `bytes=` の 1 区間だけを扱う。読めない指定や複数の区間は、無視して全体を返す（RFC 9110） */
function byteRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header);
  const [, first = '', last = ''] = match ?? [];
  if (first === '') {
    if (last === '') return null;
    const suffix = Number(last);
    return suffix === 0 || size === 0 ? 'unsatisfiable' : { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null;
  if (start >= size) return 'unsatisfiable';
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

function disposition(name: string, type: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  const kind = inline || previewKind(type) !== null ? 'inline' : 'attachment';
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** 中身を返す。Safari の映像のために、区間の指定（Range）に応じる。`openPdf` は、PDF を画面で開く */
export async function serveFile(env: Env, request: Request, id: string, openPdf = false): Promise<Response> {
  const file = await hubOf(env).file(id);
  if (file === null) return notFound();
  const pdf = openPdf && file.type === 'application/pdf';
  const headers = new Headers({
    'Content-Type': file.type,
    'Content-Disposition': disposition(file.name, file.type, pdf),
    'Content-Security-Policy': pdf ? PDF_CSP : FILE_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
  });
  const range = byteRange(request.headers.get('Range'), file.size);
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range === null ? file.size : range.end - range.start + 1;
  const object = await env.FILES.get(id, range === null ? {} : { range: { offset: range.start, length } });
  if (object === null) return notFound();
  headers.set('Content-Length', String(length));
  if (range !== null) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
  return new Response(object.body, { status: range === null ? 200 : 206, headers });
}
