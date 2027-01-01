// アーティファクトの枠の橋渡し（F21・F22）。枠はハブと直接は話せないので、この画面が代わりに読み書きする。
// 扱うのは、この画面が持つアーティファクトだけ（どれを対象にするかを、枠は選べない）
import { download, open, send } from './artifact-actions.ts';
import { autosubmit } from './autosubmit.ts';

/** 終わっていない要求の上限（暴走した枠を止める） */
const PENDING_MAX = 100;
const POLL_MS = 2000;
const PRESENCE_MS = 4000;
const PRESENCE_GAP_MS = 500;
/** 1 回開いている間に、ハブへ知らせるエラーの数 */
const ERRORS_MAX = 20;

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
    const response = await fetch(`${url}?since=${revision}`);
    if (!response.ok) return;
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
    });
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

  // 在席は、アプリが使う時だけ知らせる
  // `randomUUID` は https か localhost でしか使えない
  const client = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let here: string | null = null;
  let present = false;
  // 知らせは 1 つずつ。続けて変わる値は、まとめて次の 1 回で送る（枠が回し続けても、要求を増やさない）
  let beating = false;
  let changed = false;
  const beat = async (): Promise<void> => {
    if (document.hidden || closed) return;
    if (beating) {
      changed = true;
      return;
    }
    beating = true;
    try {
      const found = (await ask('presence', JSON.stringify({ client, value: here }))) as { people: unknown };
      post({ sympathy: 'presence', people: found.people });
    } finally {
      setTimeout(() => {
        beating = false;
        if (!changed) return;
        changed = false;
        void beat().catch(() => {});
      }, PRESENCE_GAP_MS);
    }
  };
  const presence = (value: unknown): void => {
    if (value !== undefined) here = value === null ? null : JSON.stringify(value);
    if (present && value === undefined) return;
    if (!present) setInterval(() => void beat().catch(() => {}), PRESENCE_MS);
    present = true;
    void beat().catch(() => {});
  };

  /** 本人の確認が要る操作。返すのは、行ったかどうか */
  const act = (data: {
    sympathy: unknown;
    value?: unknown;
    to?: unknown;
    name?: unknown;
    blob?: unknown;
    url?: unknown;
  }) => {
    if (data.sympathy === 'send') {
      return send(data.value, data.to, (body) => ask('send', JSON.stringify({ ...body, version })));
    }
    return data.sympathy === 'download' ? download(data.name, data.blob) : open(data.url);
  };

  window.addEventListener('message', (event) => {
    if (closed || event.source !== frame.contentWindow) return;
    const data = event.data as {
      sympathy?: unknown;
      id?: unknown;
      key?: unknown;
      value?: unknown;
      request?: { op?: unknown };
      uri?: unknown;
      text?: unknown;
      to?: unknown;
      name?: unknown;
      blob?: unknown;
      url?: unknown;
    } | null;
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
      void answer(id, () => act({ ...data, sympathy }));
      return;
    }
    if (sympathy !== 'set' && sympathy !== 'db') return;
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
  void refresh();
  setInterval(() => {
    if (!document.hidden && !closed) void refresh();
  }, POLL_MS);
}
