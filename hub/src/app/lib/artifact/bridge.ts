// アーティファクトの枠の橋渡し（F21・F22）。枠はハブと直接は話せないので、この画面が代わりに読み書きする。
// 扱うのは、この画面が持つアーティファクトだけ（どれを対象にするかを、枠は選べない）
import { artifactPath } from '../../../paths.ts';
import { postJson, reasonOf, request } from '../api.ts';
import { download, open, type SendTarget, send } from './actions.tsx';
import type { Confirm } from './confirm.ts';
import { appFileRequest } from './files.tsx';
import { presenceBeacon } from './presence.ts';

/** 終わっていない要求の上限（暴走した枠を止める） */
const PENDING_MAX = 100;
const POLL_MS = 2000;
/** 1 回開いている間に、ハブへ知らせるエラーの数 */
const ERRORS_MAX = 20;

/** 枠から届くメッセージ。どの欄も非信頼で、使う所で確かめる */
interface FrameMessage {
  readonly sympathy?: unknown;
  readonly id?: unknown;
  readonly key?: unknown;
  readonly value?: unknown;
  readonly request?: { readonly op?: unknown };
  readonly uri?: unknown;
  readonly text?: unknown;
  readonly to?: unknown;
  readonly name?: unknown;
  readonly blob?: unknown;
  readonly url?: unknown;
  readonly op?: unknown;
  readonly base?: unknown;
}

export interface Bridged {
  readonly id: string;
  readonly version: number;
  readonly confirm: Confirm;
  readonly target: SendTarget;
  /** この版では許していない通信を、枠がしようとした相手 */
  readonly onBlocked: (hosts: string[]) => void;
}

/** `box` の中に枠を作り、橋渡しを始める。返すのは、後始末 */
export function bridge(box: HTMLElement, { id, version, confirm, target, onBlocked }: Bridged): () => void {
  const url = `${artifactPath(id)}/state`;
  const frame = document.createElement('iframe');
  // `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.title = 'アーティファクト（隔離した枠）';
  frame.className = 'block size-full border-0 bg-white';
  let revision = -1;
  let state: unknown = null;
  let pending = 0;
  let running = 0;
  let writes: Promise<void> = Promise.resolve();
  let loads = 0;
  let ready = false;
  const blocked = new Set<string>();
  const showBlocked = (uri: unknown): void => {
    if (typeof uri !== 'string' || blocked.size >= 3) return;
    let host: string;
    try {
      host = new URL(uri).host;
    } catch {
      return;
    }
    blocked.add(host);
    onBlocked([...blocked]);
  };
  // 枠が別の文書へ移ったら、その先には状態を渡さない
  let closed = false;
  let disposed = false;

  const post = (message: Record<string, unknown>): void => {
    if (!closed) frame.contentWindow?.postMessage(message, '*');
  };
  // 書いている間は、古い状態で上書きしない
  const share = (): void => {
    if (state !== null && pending === 0) post({ sympathy: 'state', state });
  };
  const refresh = async (): Promise<void> => {
    const data = (await (await request(`${url}?since=${revision}`)).json()) as { revision: number; state?: unknown };
    if (data.state === undefined) return;
    revision = data.revision;
    state = data.state;
    share();
  };

  /** この画面のアーティファクトへの要求。断られた理由は、投げる */
  const ask = async (route: 'state' | 'db' | 'errors' | 'presence' | 'send', body: string): Promise<unknown> =>
    (await request(url.replace(/state$/, route), postJson(body))).json();

  const answer = async (id: number, run: () => Promise<unknown>): Promise<void> => {
    let value: unknown = null;
    let error: string | null = null;
    try {
      value = await run();
    } catch (e) {
      error = reasonOf(e);
    }
    post({ sympathy: 'result', id, value, error });
  };

  /** ハブの状態を取り直す（断られた値を画面に残さない・表の変化を知らせる） */
  const reload = async (): Promise<void> => {
    revision = -1;
    // 取り直せなくても、後の書き込みは続ける（次の読み直しで追いつく）
    await refresh().catch(() => {});
  };

  const write = async (id: number, key: string, value: unknown): Promise<void> => {
    // 枠を片付けた後は、待っていた書き込みを始めない（閉じた・切り替えた前のアプリを書き換えない）
    if (disposed) return;
    // 直列化できない値（BigInt・循環）は、依頼の中で投げさせて、枠に理由を返す（後の書き込みを止めない）
    await answer(id, () => {
      const text = value === null || value === undefined ? null : JSON.stringify(value);
      return ask('state', JSON.stringify({ key, value: text }));
    });
    pending -= 1;
    await reload();
  };

  const errors = new Set<string>();
  const report = (text: unknown): void => {
    if (typeof text !== 'string' || errors.has(text) || errors.size >= ERRORS_MAX) return;
    errors.add(text);
    void ask('errors', JSON.stringify({ version, text })).catch(() => {});
  };

  const presence = presenceBeacon({
    send: (body) => ask('presence', body),
    show: (people) => post({ sympathy: 'presence', people }),
    closed: () => closed,
  });

  const filesUrl = url.replace(/state$/, 'files');

  /** 本人の確認が要る操作。返すのは、行ったかどうか */
  const act = (data: FrameMessage) => {
    if (data.sympathy === 'send') {
      return send(confirm, target, data.value, data.to, (body) => ask('send', JSON.stringify({ ...body, version })));
    }
    return data.sympathy === 'download' ? download(confirm, data.name, data.blob) : open(confirm, data.url);
  };

  const receive = (event: MessageEvent): void => {
    if (closed || event.source !== frame.contentWindow) return;
    const data = event.data as FrameMessage | null;
    // 枠に最初に足したスクリプトが、1 回だけ名乗る。2 回目は、別の文書へ移った
    if (data?.sympathy === 'ready') {
      if (ready) closed = true;
      else share();
      ready = true;
    }
    if (data?.sympathy === 'blocked') showBlocked(data.uri);
    if (data?.sympathy === 'error') report(data.text);
    if (data?.sympathy === 'presence') presence.report(data.value);
    if (data === null || typeof data.id !== 'number') return;
    const { sympathy, id, key, value, request } = data;
    if (sympathy === 'send' || sympathy === 'download' || sympathy === 'open') {
      void answer(id, () => act(data));
      return;
    }
    if (sympathy !== 'set' && sympathy !== 'db' && sympathy !== 'files') return;
    if (pending + running >= PENDING_MAX) {
      post({ sympathy: 'result', id, error: '要求が多すぎます' });
      return;
    }
    if (sympathy === 'set') {
      if (typeof key !== 'string') return;
      pending += 1;
      writes = writes.then(() => write(id, key, value));
      return;
    }
    running += 1;
    if (sympathy === 'files') {
      void answer(id, () => appFileRequest(confirm, filesUrl, data)).then(() => {
        running -= 1;
      });
      return;
    }
    void answer(id, () => ask('db', JSON.stringify(request ?? null))).then(async () => {
      running -= 1;
      // 表を変えたら、すぐ取り直して知らせる
      if (request?.op !== 'list' && request?.op !== 'get') await reload();
    });
  };
  window.addEventListener('message', receive);
  frame.addEventListener('load', () => {
    loads += 1;
    if (loads > 1) closed = true;
    else share();
  });
  frame.src = `${artifactPath(id)}/frame?v=${version}`;
  box.append(frame);
  // 通信が切れていても、次の回で取り直す
  const tick = () => void refresh().catch(() => {});
  tick();
  const poll = setInterval(() => {
    if (!document.hidden && !closed) tick();
  }, POLL_MS);
  return () => {
    disposed = true;
    closed = true;
    window.removeEventListener('message', receive);
    clearInterval(poll);
    presence.stop();
    frame.remove();
  };
}
