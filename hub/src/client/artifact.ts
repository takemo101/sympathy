// アーティファクトの枠の橋渡し（F21・F22）。枠はハブと直接は話せないので、この画面が代わりに読み書きする。
// 扱うのは、この画面が持つアーティファクトだけ（どれを対象にするかを、枠は選べない）
import { download, open, send } from './artifact-actions.ts';
import { appFiles } from './artifact-files.ts';
import { presenceBeacon } from './artifact-presence.ts';
import { autosubmit } from './autosubmit.ts';
import { loginExpired } from './dom.ts';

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

autosubmit();
const box = document.querySelector<HTMLElement>('[data-artifact]');
if (box !== null) bridge(box);

function bridge(box: HTMLElement): void {
  const url = box.dataset.state ?? '';
  const frame = document.createElement('iframe');
  // `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.title = 'アーティファクト（隔離した枠）';
  let revision = -1;
  let state: unknown = null;
  let pending = 0;
  let running = 0;
  let writes: Promise<void> = Promise.resolve();
  let loads = 0;
  let ready = false;
  /** この版では許していない通信を、枠がしようとした相手。帯は、許可していない版の画面にだけある */
  const notice = document.querySelector<HTMLElement>('[data-blocked]');
  const blocked = new Set<string>();
  const showBlocked = (uri: unknown): void => {
    if (notice === null || typeof uri !== 'string' || blocked.size >= 3) return;
    let host: string;
    try {
      host = new URL(uri).host;
    } catch {
      return;
    }
    blocked.add(host);
    const list = notice.querySelector('[data-hosts]');
    if (list !== null) list.textContent = `接続先: ${[...blocked].join('、')}`;
    notice.hidden = false;
  };
  // 枠が別の文書へ移ったら、その先には状態を渡さない
  let closed = false;

  const post = (message: Record<string, unknown>): void => {
    if (!closed) frame.contentWindow?.postMessage(message, '*');
  };
  // 書いている間は、古い状態で上書きしない
  const share = (): void => {
    if (state !== null && pending === 0) post({ sympathy: 'state', state });
  };
  const refresh = async (): Promise<void> => {
    const response = await fetch(`${url}?since=${revision}`, { redirect: 'manual' });
    if (loginExpired(response) || !response.ok) return;
    const data = (await response.json()) as { revision: number; state?: unknown };
    if (data.state === undefined) return;
    revision = data.revision;
    state = data.state;
    share();
  };

  /** この画面のアーティファクトへの要求。断られた理由は、投げる */
  const ask = async (route: 'state' | 'db' | 'errors' | 'presence' | 'send', body: string): Promise<unknown> => {
    const response = await fetch(route === 'state' ? url : url.replace(/state$/, route), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      redirect: 'manual',
    });
    if (loginExpired(response)) throw new Error('ログインの期限が切れました');
    const answer = (await response.json()) as { message?: string } | null;
    if (!response.ok) throw new Error(answer?.message ?? '失敗しました');
    return answer;
  };

  const answer = async (id: number, run: () => Promise<unknown>): Promise<void> => {
    let value: unknown = null;
    let error: string | null = null;
    try {
      value = await run();
    } catch (e) {
      error = e instanceof Error ? e.message : '失敗しました';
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
    const text = value === null || value === undefined ? null : JSON.stringify(value);
    await answer(id, () => ask('state', JSON.stringify({ key, value: text })));
    pending -= 1;
    await reload();
  };

  const version = Number(box.dataset.version);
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

  const files = appFiles(url.replace(/state$/, 'files'));

  /** 本人の確認が要る操作。返すのは、行ったかどうか */
  const act = (data: FrameMessage) => {
    if (data.sympathy === 'send') {
      return send(data.value, data.to, (body) => ask('send', JSON.stringify({ ...body, version })));
    }
    return data.sympathy === 'download' ? download(data.name, data.blob) : open(data.url);
  };

  window.addEventListener('message', (event) => {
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
    if (data?.sympathy === 'presence') presence(data.value);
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
      void answer(id, () => files(data)).then(() => {
        running -= 1;
      });
      return;
    }
    const body = JSON.stringify(request ?? null);
    void answer(id, () => ask('db', body)).then(async () => {
      running -= 1;
      // 表を変えたら、すぐ取り直して知らせる
      if (request?.op !== 'list' && request?.op !== 'get') await reload();
    });
  });
  frame.addEventListener('load', () => {
    loads += 1;
    if (loads > 1) closed = true;
    else share();
  });
  frame.src = box.dataset.frame ?? '';
  box.append(frame);
  // 通信が切れていても、次の回で取り直す
  const tick = () => void refresh().catch(() => {});
  tick();
  setInterval(() => {
    if (!document.hidden && !closed) tick();
  }, POLL_MS);
}
