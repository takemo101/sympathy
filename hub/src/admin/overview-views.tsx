import type { AdminKey } from '../admin-keys.ts';
import type { MachineView, Overview, ProjectUsage, ProjectView } from '../hub-types.ts';
import type { ConnectionKind, MessageState } from '../store-types.ts';
import { Icon } from './icons.tsx';
import { AddAdminKey, AdminKeys, RemoveAdminKey } from './key-views.tsx';
import { Modal, Page, type Shell } from './layout.tsx';
import { AddMachine, MachineSettings, MachineTable, Revoke } from './machine-views.tsx';
import { duration, party, Short, STATE, State } from './view-common.tsx';

const CONNECTION: Record<ConnectionKind, string> = {
  connected: '接続',
  disconnected: '切断',
  replaced: '置き換え',
  revoked: '失効',
  rotated: 'キーの自動更新',
  rekeyed: 'キーの再発行',
};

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
