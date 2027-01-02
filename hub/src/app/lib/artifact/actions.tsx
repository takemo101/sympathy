// アプリが頼む操作（F25）：エージェントへの送信・ファイルの保存・リンクを開く。どれも、本人が確かめてから行う
// （確認の決まりは confirm.ts）
import { readable } from '../../../../../shared/text.ts';
import { UNTITLED } from '../../../chat.ts';
import type { ArtifactPageData } from '../../../hub-types.ts';
import type { Confirm } from './confirm.ts';

const NAME_MAX = 100;
const SIZE_MAX = 50 * 1024 * 1024;
const URL_MAX = 4096;

/** 確認の画面で見せる大きさ */
export const kilobytes = (blob: Blob): string => `${Math.ceil(blob.size / 1024).toLocaleString()} KB`;

/** 送信先の候補。`session` は初期値（null なら新しく作る）で、送った後は送った先になる */
export interface SendTarget {
  readonly made: string;
  readonly members: readonly string[];
  sessions: ArtifactPageData['sessions'];
  session: string | null;
}

const FIELD = 'w-full rounded-lg border border-input bg-background px-2.5 py-1.5';

/** 送る前に、宛先・セッション・本文を本人が確かめる（直せる） */
export function send(
  confirm: Confirm,
  target: SendTarget,
  value: unknown,
  to: unknown,
  post: (body: object) => Promise<unknown>,
): Promise<boolean> {
  const text = readable((typeof value === 'string' ? value : JSON.stringify(value, null, 2)) ?? '');
  const suggested: unknown[] = Array.isArray(to) ? to : [to];
  const { members, sessions, session } = target;
  return confirm({
    title: 'エージェントに送りますか',
    label: '送る',
    body: (
      <>
        <p className="text-muted-foreground">
          このアプリが用意した内容です。確かめて、必要なら直してから送ってください。
        </p>
        {members.length === 0 ? (
          <p>ワークスペースに参加者がいません。</p>
        ) : (
          <fieldset>
            <legend className="mb-1 font-medium">宛先</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {members.map((address) => (
                <label key={address} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    name="to"
                    value={address}
                    defaultChecked={members.length === 1 || suggested.includes(address)}
                  />
                  <span>{address}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="flex flex-col gap-1">
          セッション
          <select className={FIELD} defaultValue={session ?? ''}>
            <option value="">新しく作る</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title === '' ? UNTITLED : s.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          内容
          <textarea className={`${FIELD} max-h-60 overflow-y-auto`} rows={8} data-read defaultValue={text} />
        </label>
        <p className="text-muted-foreground" data-count>
          {`${text.split('\n').length} 行・${[...text].length} 文字。末尾まで見ると送れます`}
        </p>
      </>
    ),
    run: async (root) => {
      const recipients = [...root.querySelectorAll<HTMLInputElement>('input[name="to"]:checked')].map((b) => b.value);
      if (recipients.length === 0) throw new Error('宛先を選んでください');
      const sent = (await post({
        session: root.querySelector('select')?.value || null,
        to: recipients,
        body: readable(root.querySelector('textarea')?.value ?? ''),
      })) as { session: string };
      // 次の送信も、同じセッションへ（画面を読み直す前でも、増やさない）
      if (!target.sessions.some((s) => s.id === sent.session)) {
        target.sessions = [...target.sessions, { id: sent.session, title: target.made }];
      }
      target.session = sent.session;
    },
  });
}

const fileName = (name: unknown): string =>
  (typeof name === 'string' ? name : '')
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_')
    .replace(/^\.+/, '')
    .slice(0, NAME_MAX) || 'download';

export function download(confirm: Confirm, name: unknown, blob: unknown): Promise<boolean> {
  if (!(blob instanceof Blob) || blob.size > SIZE_MAX) return Promise.reject(new Error('保存できるのは 50MB までです'));
  const safe = fileName(name);
  return confirm({
    title: 'ファイルを保存しますか',
    label: '保存',
    body: <p className="[overflow-wrap:anywhere]">{`${safe}（${kilobytes(blob)}）`}</p>,
    run: async () => {
      // 種類を付けない：この画面のオリジンで、開いて実行されないように
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = safe;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  });
}

export function open(confirm: Confirm, target: unknown): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(typeof target === 'string' ? target : '');
  } catch {
    return Promise.reject(new Error('URL の形が違います'));
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.href.length > URL_MAX) {
    return Promise.reject(new Error('開けるのは http と https の URL だけです'));
  }
  // `https://信頼できる名前@別の相手` のような見せかけは断る
  if (url.username !== '' || url.password !== '') return Promise.reject(new Error('利用者名を含む URL は開けません'));
  return confirm({
    title: 'このリンクを開きますか',
    label: '開く',
    body: (
      <>
        <p className="text-muted-foreground">このアプリが指定した先です。新しいタブで開きます。</p>
        <p>
          開く先: <b data-host>{url.host}</b>
        </p>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" data-url>
          {url.href}
        </pre>
      </>
    ),
    run: async () => {
      window.open(url.href, '_blank', 'noopener,noreferrer');
    },
  });
}
