import type { PropsWithChildren } from 'hono/jsx';
import { OWNER } from '../../../shared/protocol.ts';
import type { AdminKey } from '../admin-keys.ts';
import type { InboxRow, MachineView, Overview, ProjectUsage, ProjectView, Scope, ShownMessage } from '../hub.ts';
import type { ConnectionKind, MessageState, MessageSummary } from '../store.ts';
import { Attachments } from './file-views.tsx';
import { Icon } from './icons.tsx';
import { Document, LINK, Modal, Page, ScopeFilter, type Shell, scopeName, scopeQuery, Tabs } from './layout.tsx';

/** 日本時間の `YYYY-MM-DD HH:MM:SS`。夏時間がないので、9 時間ずらすだけでよい */
export const jst = (at: number): string =>
  new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

const Time = ({ at }: { at: number }) => <span class="nowrap">{`${jst(at)} JST`}</span>;

/** 一覧用の短い時刻（日本時間の `MM/DD HH:MM`） */
export const shortTime = (at: number): string => jst(at).slice(5, 16).replace('-', '/');

const Short = ({ at }: { at: number }) => (
  <span class="nowrap" title={`${jst(at)} JST`}>
    {shortTime(at)}
  </span>
);

/** 画面からの依頼の送り主は、内部の名前（`@owner`）で出さない */
const party = (address: string): string => (address === OWNER ? '画面' : address);

/** 常駐の時計とハブの時計がずれても、負の値は出さない */
function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 時間 ${Math.floor((seconds % 3600) / 60)} 分`;
}

const CONNECTION: Record<ConnectionKind, string> = {
  connected: '接続',
  disconnected: '切断',
  replaced: '置き換え',
  revoked: '失効',
  rotated: 'キーの自動更新',
  rekeyed: 'キーの再発行',
};

export const STATE: Record<MessageState, { label: string; tone: string }> = {
  queued: { label: '待機中', tone: 'warn' },
  running: { label: '処理中', tone: 'warn' },
  done: { label: '完了', tone: 'off' },
};

/** 受信箱の依頼（`later`）は、取り出される前と後の呼び方が違う */
export const State = ({ state, later = false }: { state: MessageState; later?: boolean }) => (
  <span class={`badge ${STATE[state].tone}`}>
    {later && state !== 'done' ? (state === 'queued' ? '受信箱' : '対応中') : STATE[state].label}
  </span>
);

const Kind = ({ kind, ok }: { kind: 'request' | 'reply'; ok: boolean }) => {
  if (kind === 'request') return <span>依頼</span>;
  return ok ? <span>返信（成功）</span> : <span class="bad">返信（失敗）</span>;
};

const Standalone = ({ nonce, title, children }: PropsWithChildren<{ nonce: string; title: string }>) => (
  <Document nonce={nonce} title={title}>
    <main class="standalone">
      <p class="brand">sympathy</p>
      <h1>{title}</h1>
      {children}
    </main>
  </Document>
);

export const NoticePage = ({
  nonce,
  title,
  back,
  backLabel = '戻る',
  children,
}: PropsWithChildren<{ nonce: string; title: string; back?: string; backLabel?: string }>) => (
  <Standalone nonce={nonce} title={title}>
    <p>{children}</p>
    {back !== undefined && (
      <a class="button quiet" href={back}>
        {backLabel}
      </a>
    )}
  </Standalone>
);

export const LoginPage = ({ nonce, error }: { nonce: string; error: string | null }) => (
  <Standalone nonce={nonce} title="ハブにログイン">
    {error !== null && (
      <p class="alert" role="alert">
        {error}
      </p>
    )}
    <form class="stack" method="post" action="/admin/login">
      <div>
        <label for="token">管理トークン</label>
        <input id="token" name="token" type="password" autocomplete="current-password" required />
      </div>
      <button type="submit">ログイン</button>
    </form>
    <p class="muted">ハブの ADMIN_TOKEN に設定した文字列です。</p>
  </Standalone>
);

const MachineTable = ({ machines, now, owners }: { machines: MachineView[]; now: number; owners: boolean }) => (
  <table>
    <thead>
      <tr>
        <th>名前</th>
        {owners && <th>持ち主</th>}
        <th>状態</th>
        <th>最終応答</th>
        <th>接続・切断</th>
        <th>バージョン</th>
        <th>他の端末への依頼</th>
      </tr>
    </thead>
    <tbody>
      {machines.map((m) => (
        // 行のどこを押しても、設定を開く（`client/ui.ts`）。スクリプトがなくても、名前のリンクで開ける
        <tr data-href={`/admin/machines/${m.name}`}>
          <td data-label="名前">
            <a href={`/admin/machines/${m.name}`} title={`${m.name} の設定`}>
              {m.name}
            </a>
          </td>
          {owners && (
            <td class="keep" data-label="持ち主">
              {m.ownerName}
            </td>
          )}
          <td data-label="状態">
            <span class={`badge ${LINK[m.link].tone}`}>{LINK[m.link].label}</span>
          </td>
          <td data-label="最終応答">{m.lastSeenAt === null ? '—' : `${duration(now - m.lastSeenAt)}前`}</td>
          <td data-label="時刻">
            <LinkChange machine={m} />
          </td>
          <td data-label="バージョン">{m.version ?? '—'}</td>
          <td class="keep" data-label="他への依頼">
            {m.reach ? <span class="badge warn">許可</span> : <span class="muted">不可</span>}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

const LinkChange = ({ machine }: { machine: MachineView }) =>
  machine.changedAt === null ? (
    <span>—</span>
  ) : (
    <span>
      {machine.link === 'offline' ? '切断 ' : '接続 '}
      <Short at={machine.changedAt} />
    </span>
  );

/** 端末 1 台の状態と設定。保存すると、開いたまま描き直す */
const MachineSettings = ({ machine: m, now }: { machine: MachineView; now: number }) => (
  <Modal id="machine" title={`端末 ${m.name}`} open back="/admin">
    <dl>
      <dt>状態</dt>
      <dd>
        <span class={`badge ${LINK[m.link].tone}`}>{LINK[m.link].label}</span>
        {m.lastSeenAt !== null && <span class="muted">（最終応答 {duration(now - m.lastSeenAt)}前）</span>}
      </dd>
      <dt>{m.link === 'offline' ? '切断した時刻' : '接続した時刻'}</dt>
      <dd>{m.changedAt === null ? '—' : <Short at={m.changedAt} />}</dd>
      <dt>バージョン</dt>
      <dd>{m.version ?? '—'}</dd>
      <dt>追加日</dt>
      <dd>{jst(m.createdAt).slice(0, 10)}</dd>
      {!m.mine && (
        <>
          <dt>持ち主</dt>
          <dd>{m.ownerName}</dd>
        </>
      )}
    </dl>
    {m.mine && <OwnSettings machine={m} />}
    <div class="modal-actions">
      <a class="button quiet remove" href={`/admin/machines/${m.name}/revoke`}>
        失効…
      </a>
      <a class="button quiet" href="/admin">
        閉じる
      </a>
    </div>
  </Modal>
);

/** 持ち主だけが変えられる設定 */
const OwnSettings = ({ machine: m }: { machine: MachineView }) => (
  <>
    <section class="setting">
      <h3>端末のキー</h3>
      <p class="muted">発行日 {jst(m.keyAt).slice(0, 10)}</p>
      <form method="post" action={`/admin/machines/${m.name}/rotation`} data-autosubmit>
        <label for="days">自動更新</label>
        <div class="button-row">
          <select id="days" name="days">
            {[...new Set([7, 30, 90, 0, m.rotateDays])].map((days) => (
              <option value={days} selected={days === m.rotateDays}>
                {days === 0 ? 'しない' : `${days} 日ごと`}
              </option>
            ))}
          </select>
          <button type="submit" class="quiet sm">
            保存
          </button>
        </div>
      </form>
      <button type="button" class="quiet sm" popovertarget="rekey">
        キーを再発行…
      </button>
    </section>
    <section class="setting">
      <h3>他の端末への依頼</h3>
      <form method="post" action={`/admin/machines/${m.name}/reach`}>
        <input type="hidden" name="reach" value={m.reach ? 'off' : 'on'} />
        <button
          type="submit"
          class="switch"
          role="switch"
          aria-checked={m.reach ? 'true' : 'false'}
          aria-label={`${m.name} から他の端末への依頼を許可する`}
        >
          <span aria-hidden="true" />
          {m.reach ? '許可' : '不可'}
        </button>
      </form>
      <p class="muted">この端末のコマンドやエージェントから、他の端末へ依頼できます。</p>
    </section>
    <section class="setting">
      <h3>ワークスペースの操作</h3>
      <form method="post" action={`/admin/machines/${m.name}/manage`}>
        <input type="hidden" name="manage" value={m.manage ? 'off' : 'on'} />
        <button
          type="submit"
          class="switch"
          role="switch"
          aria-checked={m.manage ? 'true' : 'false'}
          aria-label={`${m.name} からワークスペースの操作を許可する`}
        >
          <span aria-hidden="true" />
          {m.manage ? '許可' : '不可'}
        </button>
      </form>
      <p class="muted">この端末のコマンドから、ワークスペースを作成・設定できます。他の端末への指示も変えられます。</p>
    </section>
    <Modal id="rekey" title={`端末 ${m.name} のキーを再発行しますか`}>
      <p>
        いまのキーはすぐ無効になり、新しいキーでログインするまで接続できません。この端末が送った未完了の依頼は取り消されます。
      </p>
      <form class="modal-actions" method="post" action={`/admin/machines/${m.name}/rekey`}>
        <button type="button" class="quiet" popovertarget="rekey" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit" class="danger">
          再発行する
        </button>
      </form>
    </Modal>
  </>
);

const Work = ({ status, now }: { status: ProjectView['status']; now: number }) => {
  if (status === null) return <span class="muted">—</span>;
  if (!status.running) return <span class="badge off">待機</span>;
  return (
    <span class="badge warn">{status.since === null ? '処理中' : `処理中（${duration(now - status.since)}）`}</span>
  );
};

const ProjectTable = ({ projects, now }: { projects: ProjectView[]; now: number }) => (
  <table>
    <thead>
      <tr>
        <th>宛先</th>
        <th>役割</th>
        <th>エージェント</th>
        <th>権限</th>
        <th>状態</th>
        <th>待ち</th>
        <th>直近のエラー</th>
      </tr>
    </thead>
    <tbody>
      {projects.map((p) => (
        <tr data-href={`/admin/projects/${p.address}`}>
          <td class="keep" data-label="宛先">
            <a href={`/admin/projects/${p.address}`} title={`${p.address} の詳細`}>
              {p.address}
            </a>
          </td>
          <td data-label="役割">{p.description === '' ? <span class="muted">—</span> : p.description}</td>
          <td data-label="エージェント">{p.agent}</td>
          <td data-label="権限">
            <span class={`badge ${p.access === 'write' ? 'warn' : 'off'}`}>
              {p.access === 'write' ? '読み書き' : '読み取り'}
            </span>
          </td>
          <td data-label="状態">
            <Work status={p.status} now={now} />
          </td>
          <td class="keep" data-label="待ち">
            {p.status === null ? '—' : `${p.status.queued} 件`}
          </td>
          <td data-label="直近のエラー">
            {p.status?.error == null ? <span class="muted">—</span> : <span class="bad">{p.status.error}</span>}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** プロジェクトの詳細：どのワークスペースにいて、最近何を頼まれたか */
const ProjectDetail = ({ project: p, usage, now }: { project: ProjectView; usage: ProjectUsage; now: number }) => (
  <Modal id="project" title={p.address} open back="/admin">
    <dl>
      <dt>役割</dt>
      <dd>{p.description === '' ? <span class="muted">—</span> : p.description}</dd>
      <dt>エージェント</dt>
      <dd>
        {p.agent}{' '}
        <span class={`badge ${p.access === 'write' ? 'warn' : 'off'}`}>
          {p.access === 'write' ? '読み書き' : '読み取り'}
        </span>
      </dd>
      <dt>状態</dt>
      <dd>
        <Work status={p.status} now={now} />
        {p.status !== null && p.status.queued > 0 && <span class="muted">（待ち {p.status.queued} 件）</span>}
      </dd>
      {p.status?.error != null && (
        <>
          <dt>直近のエラー</dt>
          <dd class="bad">{p.status.error}</dd>
        </>
      )}
    </dl>
    <section class="setting">
      <h3>ワークスペース</h3>
      {usage.workspaces.length === 0 ? (
        <p class="muted">どのワークスペースにも参加していません。</p>
      ) : (
        <ul class="plain">
          {usage.workspaces.map((w) => (
            <li>
              <a href={`/admin/chat/${w.id}`}>{w.name}</a>
              {w.readOnly && <span class="badge off">読み取りのみ</span>}
              {w.role !== '' && <span class="muted">{w.role}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
    <section class="setting">
      <h3>最近の依頼</h3>
      {usage.recent.length === 0 ? (
        <p class="muted">ありません。</p>
      ) : (
        <ul class="plain recent">
          {usage.recent.map((r) => (
            <li>
              <a href={`/admin/messages/${r.id}`}>
                <Short at={r.createdAt} />
              </a>
              <Result state={r.state} ok={r.ok} />
              <span class="muted">{party(r.from)} から</span>
              <p>{r.excerpt}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
    <div class="modal-actions">
      <a class="button quiet" href="/admin">
        閉じる
      </a>
    </div>
  </Modal>
);

/** 依頼の結果。返信があれば成否、なければ配達の状態 */
const Result = ({ state, ok }: { state: MessageState; ok: boolean | null }) => {
  if (ok === null) return <State state={state} />;
  return <span class={`badge ${ok ? 'ok' : 'bad'}`}>{ok ? '成功' : '失敗'}</span>;
};

const AddMachine = ({ error }: { error: string | null }) => (
  <Modal id="add-machine" title="端末を追加" error={error ?? undefined} open back="/admin">
    <form method="post" action="/admin/machines">
      <label for="name">端末の名前</label>
      <input
        id="name"
        name="name"
        placeholder="例: macbook"
        pattern="[a-z0-9][a-z0-9_\-]{0,31}"
        title="半角の英小文字・数字・_・-（32 文字まで）"
        autocapitalize="none"
        autocomplete="off"
        required
        autofocus
      />
      <p class="muted">半角の英小文字・数字・_・-（32 文字まで）</p>
      <div class="modal-actions">
        <a class="button quiet" href="/admin">
          やめる
        </a>
        <button type="submit">端末を追加</button>
      </div>
    </form>
  </Modal>
);

const Revoke = ({ name }: { name: string }) => (
  <Modal id="revoke" title={`端末 ${name} を失効しますか`} open back={`/admin/machines/${name}`}>
    <p>接続を切り、キーを無効にします。{name} の未完了の依頼は取り消されます。元に戻せません。</p>
    <form class="modal-actions" method="post" action={`/admin/machines/${name}/revoke`}>
      <a class="button quiet" href={`/admin/machines/${name}`}>
        やめる
      </a>
      <button class="danger" type="submit">
        失効する
      </button>
    </form>
  </Modal>
);

/** 管理者の鍵（F24）。持つ端末の CLI は、この画面と同じ操作ができる */
const AdminKeys = ({ keys }: { keys: readonly AdminKey[] }) => (
  <section>
    <div class="section-head">
      <h2>管理者の鍵</h2>
      <a class="button sm quiet" href="/admin/admin-keys">
        <Icon name="plus" />
        鍵を発行
      </a>
    </div>
    {keys.length === 0 ? (
      <p class="muted">CLI で管理するときに発行します。</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>名前</th>
            <th>発行</th>
            <th>最後に使った</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr>
              <td data-label="名前">{key.name}</td>
              <td data-label="発行">
                <Short at={key.createdAt} />
              </td>
              <td data-label="最後に使った">
                {key.usedAt === null ? <span class="muted">まだ使っていません</span> : <Short at={key.usedAt} />}
              </td>
              <td data-label="操作">
                <a class="button quiet sm" href={`/admin/admin-keys/${key.id}`}>
                  取り消す…
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </section>
);

const AddAdminKey = ({ error }: { error: string | null }) => (
  <Modal id="add-admin-key" title="管理者の鍵を発行" error={error ?? undefined} open back="/admin">
    <form method="post" action="/admin/admin-keys">
      <label for="key-name">名前</label>
      <input id="key-name" name="name" placeholder="例: macbook" autocomplete="off" required autofocus />
      <p class="warning">
        <b>この鍵を置いた端末は、管理者と同じ操作ができます。</b>
        手元のエージェントからも実行できます。期限はありません。
      </p>
      <div class="modal-actions">
        <a class="button quiet" href="/admin">
          やめる
        </a>
        <button type="submit">発行する</button>
      </div>
    </form>
  </Modal>
);

const RemoveAdminKey = ({ adminKey }: { adminKey: AdminKey }) => (
  <Modal id="remove-admin-key" title={`管理者の鍵 ${adminKey.name} を取り消しますか`} open back="/admin">
    <p>この鍵では管理できなくなります。この鍵で追加した端末と招待、許可した外部通信は残ります。</p>
    <form class="modal-actions" method="post" action={`/admin/admin-keys/${adminKey.id}/delete`}>
      <a class="button quiet" href="/admin">
        やめる
      </a>
      <button class="danger" type="submit">
        取り消す
      </button>
    </form>
  </Modal>
);

/** 作った鍵は、今だけ見せる */
export const AdminKeyPage = ({ shell, adminKey }: { shell: Shell; adminKey: string }) => (
  <Page shell={shell} here={{ section: 'machines' }} title="管理者の鍵を発行しました" script="ui">
    <section>
      <h2>1. 鍵をコピーする</h2>
      <p class="bad">この鍵は今しか表示されません。</p>
      <pre class="secret" data-copy>
        {adminKey}
      </pre>
    </section>
    <section>
      <h2>2. 使う端末に保存する</h2>
      <p>ログイン済みの端末で実行します。</p>
      <pre data-copy>{'pbpaste | sympathy admin key && pbcopy </dev/null'}</pre>
    </section>
    <p>
      <a href="/admin">端末の一覧へ</a>
    </p>
  </Page>
);

const Counts = ({ counts }: { counts: NonNullable<Overview['counts']> }) => (
  <section>
    <h2>メッセージ</h2>
    <div class="counts">
      {(['queued', 'running', 'done'] as const).map((state) => (
        <div>
          <span class="muted">{STATE[state].label}</span>
          <b>{counts[state]}</b>
        </div>
      ))}
    </div>
  </section>
);

/** URL で開くモーダル。開いている間は読み直さない（打ちかけの名前や確認が消えない） */
export type OverviewDialog =
  | { readonly kind: 'add'; readonly error: string | null }
  | { readonly kind: 'machine'; readonly machine: MachineView }
  | { readonly kind: 'project'; readonly project: ProjectView; readonly usage: ProjectUsage }
  | { readonly kind: 'revoke'; readonly name: string }
  | { readonly kind: 'add-key'; readonly error: string | null }
  | { readonly kind: 'remove-key'; readonly adminKey: AdminKey };

export const OverviewPage = ({
  shell,
  data,
  dialog,
  access,
}: {
  shell: Shell;
  data: Overview;
  dialog?: OverviewDialog;
  /** 端末の接続に、サービストークンも要求しているか */
  access: boolean;
}) => (
  <Page
    shell={shell}
    here={{ section: 'machines' }}
    title="端末"
    refresh={dialog === undefined ? 10 : undefined}
    script="ui"
  >
    <section>
      <div class="section-head">
        <h2>端末</h2>
        <a class="button sm" href="/admin/machines">
          <Icon name="plus" />
          端末を追加
        </a>
      </div>
      {data.machines.length === 0 ? (
        <p>まだ端末がありません。</p>
      ) : (
        <>
          <MachineTable machines={data.machines} now={data.now} owners={data.machines.some((m) => !m.mine)} />
          {access && <p class="muted">端末の接続には、サービストークンも必要です（sympathy access-token）。</p>}
        </>
      )}
    </section>
    <section>
      <h2>プロジェクト</h2>
      {data.projects.length === 0 ? (
        <p class="muted">まだありません。端末で sympathy add と sympathy daemon を実行します。</p>
      ) : (
        <ProjectTable projects={data.projects} now={data.now} />
      )}
    </section>
    {data.adminKeys !== null && <AdminKeys keys={data.adminKeys} />}
    {data.counts !== null && <Counts counts={data.counts} />}
    <section>
      <h2>接続の履歴</h2>
      {data.events.length === 0 ? (
        <p class="muted">まだ接続はありません。</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>時刻</th>
              <th>端末</th>
              <th>出来事</th>
            </tr>
          </thead>
          <tbody>
            {data.events.map((event) => (
              <tr>
                <td data-label="時刻">
                  <Short at={event.at} />
                </td>
                <td data-label="端末">{event.machine}</td>
                <td data-label="出来事">{CONNECTION[event.kind]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>

    {dialog?.kind === 'add' && <AddMachine error={dialog.error} />}
    {dialog?.kind === 'project' && <ProjectDetail project={dialog.project} usage={dialog.usage} now={data.now} />}
    {dialog?.kind === 'machine' && <MachineSettings machine={dialog.machine} now={data.now} />}
    {dialog?.kind === 'revoke' && <Revoke name={dialog.name} />}
    {dialog?.kind === 'add-key' && <AddAdminKey error={dialog.error} />}
    {dialog?.kind === 'remove-key' && <RemoveAdminKey adminKey={dialog.adminKey} />}
  </Page>
);

export const KeyPage = ({
  shell,
  name,
  machineKey,
  origin,
  rekeyed,
}: {
  shell: Shell;
  name: string;
  machineKey: string;
  origin: string;
  /** 再発行（追加ではない） */
  rekeyed?: boolean;
}) => (
  <Page
    shell={shell}
    here={{ section: 'machines' }}
    title={`端末 ${name} ${rekeyed ? 'のキーを再発行しました' : 'を追加しました'}`}
    script="ui"
  >
    <section>
      <h2>1. キーをコピーする</h2>
      <p class="bad">このキーは今しか表示されません。</p>
      <pre class="secret" data-copy>
        {machineKey}
      </pre>
    </section>
    <section>
      <h2>2. {name} にする Mac でログインする</h2>

      <pre data-copy>{`pbpaste | sympathy login ${origin} && pbcopy </dev/null`}</pre>
    </section>
    {rekeyed ? (
      <p>前のキーは無効です。ログインすると再接続します。</p>
    ) : (
      <section>
        <h2>3. プロジェクトを登録して起動する</h2>
        <pre data-copy>{'sympathy add <フォルダ> --agent claude\nsympathy daemon'}</pre>
      </section>
    )}
    <p>
      <a href="/admin">端末の一覧へ</a>
    </p>
  </Page>
);

export const MessagesPage = ({
  shell,
  messages,
  scope,
}: {
  shell: Shell;
  messages: MessageSummary[];
  scope: Scope | null;
}) => (
  <Page
    shell={shell}
    here={{ section: 'history' }}
    title={scopeName(shell.nav, scope) ?? '履歴'}
    tools={scope === null ? undefined : <Tabs scope={scope} view="history" />}
  >
    <ScopeFilter nav={shell.nav} path="/admin/messages" scope={scope} />
    <section>
      {messages.length === 0 ? (
        <p>
          メッセージはありません。<a href="/admin/chat">チャット</a>から指示を送ると、ここに残ります。
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>時刻</th>
              <th>送り主</th>
              <th>宛先</th>
              <th>種類</th>
              <th>状態</th>
            </tr>
          </thead>
          <tbody>
            {messages.map((m) => (
              <tr>
                <td data-label="時刻">
                  <a href={`/admin/messages/${m.id}`}>
                    <Short at={m.createdAt} />
                  </a>
                </td>
                <td data-label="送り主">{party(m.from)}</td>
                <td data-label="宛先">{party(m.to)}</td>
                <td data-label="種類">
                  <Kind kind={m.kind} ok={m.ok} />
                </td>
                <td data-label="状態">
                  <State state={m.state} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
    <p class="muted">直近の 100 件を表示します。完了したものは 30 日で削除されます。</p>
  </Page>
);

const INBOX: Record<InboxRow['status'], { label: string; tone: string }> = {
  queued: { label: '未着手', tone: 'warn' },
  running: { label: '対応中', tone: 'warn' },
  done: { label: '完了', tone: 'off' },
  failed: { label: '失敗', tone: 'bad' },
  cancelled: { label: '取り消し', tone: 'off' },
};

export const InboxPage = ({ shell, rows, scope }: { shell: Shell; rows: InboxRow[]; scope: Scope | null }) => (
  <Page
    shell={shell}
    here={{ section: 'inbox' }}
    title={scopeName(shell.nav, scope) ?? '受信箱'}
    tools={scope === null ? undefined : <Tabs scope={scope} view="inbox" />}
  >
    <ScopeFilter nav={shell.nav} path="/admin/inbox" scope={scope} />
    <section>
      {rows.length === 0 ? (
        <p>
          受信箱は空です。<a href="/admin/chat">チャット</a>で「あとで」を付けて送ると、ここに入ります。
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>状態</th>
              <th>内容</th>
              <th>宛先</th>
              <th>送り主</th>
              <th>時刻</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr>
                <td data-label="状態">
                  <span class={`badge ${INBOX[row.status].tone}`}>{INBOX[row.status].label}</span>
                </td>
                <td data-label="内容">
                  <a href={`/admin/messages/${row.id}`}>{row.excerpt}</a>
                </td>
                <td data-label="宛先">{row.to}</td>
                <td data-label="送り主">{row.from}</td>
                <td data-label="時刻">
                  <Short at={row.createdAt} />
                </td>
                <td>
                  {(row.status === 'queued' || row.status === 'running') && (
                    <form method="post" action={`/admin/inbox/${row.id}/cancel${scopeQuery(scope)}`}>
                      <button type="submit" class="quiet sm">
                        取り消す
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
    <p class="muted">
      直近の 100 件を表示します。端末では <code>sympathy inbox</code> で取り出します。
    </p>
  </Page>
);

export const MessagePage = ({ shell, message }: { shell: Shell; message: ShownMessage }) => (
  <Page shell={shell} here={{ section: 'history' }} title="メッセージの詳細">
    <section>
      <dl>
        <dt>時刻</dt>
        <dd>
          <Time at={message.createdAt} />
        </dd>
        <dt>送り主</dt>
        <dd>{message.fromLabel}</dd>
        <dt>宛先</dt>
        <dd>{message.toLabel}</dd>
        <dt>種類</dt>
        <dd>
          <Kind kind={message.kind} ok={message.ok} />
        </dd>
        <dt>状態</dt>
        <dd>
          <State state={message.state} />
        </dd>
        <dt>受け渡し</dt>
        <dd>{message.hop}</dd>
        {message.replyTo !== null && (
          <>
            <dt>依頼</dt>
            <dd>
              <a href={`/admin/messages/${message.replyTo}`}>{message.replyTo}</a>
            </dd>
          </>
        )}
        <dt>ID</dt>
        <dd>{message.id}</dd>
      </dl>
    </section>
    <section>
      <h2>本文</h2>
      <pre>{message.body}</pre>
    </section>
    {message.files.length > 0 && (
      <section>
        <h2>添付</h2>
        <Attachments files={message.files} preview={false} />
      </section>
    )}
    <p class="button-row">
      <a class="button quiet sm" href="/admin/messages">
        一覧に戻る
      </a>
      {shell.viewer.admin && (
        <button type="button" class="quiet sm remove" popovertarget="delete">
          <Icon name="trash" />
          削除…
        </button>
      )}
    </p>
    <Modal id="delete" title="このメッセージを削除しますか">
      <p>
        {message.state === 'done'
          ? '本文と記録を削除します。元に戻せません。'
          : '宛先の処理を中止します。返信は届きません。すでに行われた変更は戻りません。'}
      </p>
      <form class="modal-actions" method="post" action={`/admin/messages/${message.id}/delete`}>
        <button type="button" class="quiet" popovertarget="delete" popovertargetaction="hide">
          やめる
        </button>
        <button class="danger" type="submit">
          削除する
        </button>
      </form>
    </Modal>
  </Page>
);
