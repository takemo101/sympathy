// 端末の一覧（概要）と、そこで開くモーダル（端末の追加・設定・失効、プロジェクト、管理者の鍵）、一度だけ見せるキー
import { Plus } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import {
  Link,
  type LoaderFunctionArgs,
  type RouteObject,
  useLoaderData,
  useLocation,
  useNavigate,
  useOutlet,
  useOutletContext,
  useParams,
  useRouteLoaderData,
} from 'react-router';
import { ErrorAlert, Muted, Section, Short, type Tone, ToneBadge } from '@/components/common';
import { CopyBlock } from '@/components/copy-block';
import { DataTable, NoRows } from '@/components/data-table';
import { Page } from '@/components/layout';
import { State } from '@/components/message-state';
import { Confirm, Modal } from '@/components/modal';
import { NotFound } from '@/components/route-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { get, post } from '@/lib/api';
import { useAction, useRefresh } from '@/lib/hooks';
import { NAME_PATTERN } from '../../../../shared/protocol.ts';
import type { AdminKey } from '../../admin-keys.ts';
import type { AdminKeyIssued, KeyIssued, MachineData, OverviewData, ProjectData } from '../../api/machines.ts';
import { ACCESS, duration, jst, LINK, party, STATE } from '../../format.ts';
import type { MachineView, Overview, ProjectView } from '../../hub-types.ts';
import { chatPath, machinePath } from '../../paths.ts';
import type { ConnectionKind, MessageState } from '../../store-types.ts';

const CONNECTION: Record<ConnectionKind, string> = {
  connected: '接続',
  disconnected: '切断',
  replaced: '置き換え',
  revoked: '失効',
  rotated: 'キーの自動更新',
  rekeyed: 'キーの再発行',
};

/** この応答でだけ届くキー */
type Issued =
  | { readonly kind: 'machine'; readonly name: string; readonly key: string; readonly rekeyed: boolean }
  | { readonly kind: 'admin'; readonly key: string };

type Show = (issued: Issued) => void;

const useOverview = () => useRouteLoaderData('overview') as OverviewData;

const Dash = () => <span className="text-muted-foreground">—</span>;

const LinkBadge = ({ link }: { link: MachineView['link'] }) => (
  <ToneBadge tone={LINK[link].tone}>{LINK[link].label}</ToneBadge>
);

const Work = ({ status, now }: { status: ProjectView['status']; now: number }) => {
  if (status === null) return <Dash />;
  if (!status.running) return <ToneBadge tone="off">待機</ToneBadge>;
  return (
    <ToneBadge tone="warn">{status.since === null ? '処理中' : `処理中（${duration(now - status.since)}）`}</ToneBadge>
  );
};

const AccessBadge = ({ access }: { access: ProjectView['access'] }) => (
  <ToneBadge tone={access === 'write' ? 'warn' : 'off'}>{ACCESS[access]}</ToneBadge>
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

function Machines({ data: { machines, now }, access }: { data: Overview; access: boolean }) {
  const owners = machines.some((m) => !m.mine);
  return (
    <Section
      title="端末"
      count={machines.length}
      tools={
        <Button asChild size="sm">
          <Link to="/admin/machines">
            <Plus />
            端末を追加
          </Link>
        </Button>
      }
    >
      {machines.length === 0 ? (
        <NoRows>まだ端末がありません。</NoRows>
      ) : (
        <>
          <DataTable
            rows={machines}
            rowKey={(m) => m.name}
            href={(m) => machinePath(m.name)}
            columns={[
              {
                head: '名前',
                cell: (m) => (
                  <Link className="underline" to={machinePath(m.name)} title={`${m.name} の設定`}>
                    {m.name}
                  </Link>
                ),
              },
              ...(owners ? [{ head: '持ち主', cell: (m: MachineView) => m.ownerName }] : []),
              { head: '状態', cell: (m) => <LinkBadge link={m.link} /> },
              { head: '最終応答', cell: (m) => (m.lastSeenAt === null ? '—' : `${duration(now - m.lastSeenAt)}前`) },
              { head: '接続・切断', cell: (m) => <LinkChange machine={m} /> },
              { head: 'バージョン', cell: (m) => m.version ?? '—' },
              {
                head: '他の端末への依頼',
                cell: (m) =>
                  m.reach ? (
                    <ToneBadge tone="warn">許可</ToneBadge>
                  ) : (
                    <span className="text-muted-foreground">不可</span>
                  ),
              },
            ]}
          />
          {access && (
            <Muted className="mt-2">端末の接続には、サービストークンも必要です（sympathy access-token）。</Muted>
          )}
        </>
      )}
    </Section>
  );
}

const Projects = ({ data: { projects, now } }: { data: Overview }) => (
  <Section title="プロジェクト" count={projects.length}>
    {projects.length === 0 ? (
      <NoRows>まだありません。端末で sympathy add と sympathy daemon を実行します。</NoRows>
    ) : (
      <DataTable
        rows={projects}
        rowKey={(p) => p.address}
        href={(p) => `/admin/projects/${p.address}`}
        columns={[
          {
            head: '宛先',
            cell: (p) => (
              <Link className="underline" to={`/admin/projects/${p.address}`} title={`${p.address} の詳細`}>
                {p.address}
              </Link>
            ),
          },
          { head: '役割', cell: (p) => (p.description === '' ? <Dash /> : p.description) },
          { head: 'エージェント', cell: (p) => p.agent },
          { head: '権限', cell: (p) => <AccessBadge access={p.access} /> },
          { head: '状態', cell: (p) => <Work status={p.status} now={now} /> },
          { head: '待ち', cell: (p) => (p.status === null ? '—' : `${p.status.queued} 件`) },
          {
            head: '直近のエラー',
            cell: (p) =>
              p.status?.error == null ? <Dash /> : <span className="text-destructive">{p.status.error}</span>,
          },
        ]}
      />
    )}
  </Section>
);

/** 管理者の鍵（F24）。持つ端末の CLI は、この画面と同じ操作ができる */
const AdminKeys = ({ keys }: { keys: readonly AdminKey[] }) => (
  <Section
    title="管理者の鍵"
    count={keys.length}
    tools={
      <Button asChild size="sm" variant="outline">
        <Link to="/admin/admin-keys">
          <Plus />
          鍵を発行
        </Link>
      </Button>
    }
  >
    {keys.length === 0 ? (
      <NoRows>CLI で管理するときに発行します。</NoRows>
    ) : (
      <DataTable
        rows={keys}
        rowKey={(k) => k.id}
        columns={[
          { head: '名前', cell: (k) => k.name },
          { head: '発行', cell: (k) => <Short at={k.createdAt} /> },
          {
            head: '最後に使った',
            cell: (k) =>
              k.usedAt === null ? (
                <span className="text-muted-foreground">まだ使っていません</span>
              ) : (
                <Short at={k.usedAt} />
              ),
          },
          {
            head: '操作',
            cell: (k) => (
              <Button asChild variant="outline" size="sm">
                <Link to={`/admin/admin-keys/${k.id}`}>取り消す…</Link>
              </Button>
            ),
          },
        ]}
      />
    )}
  </Section>
);

const Counts = ({ counts }: { counts: Record<MessageState, number> }) => (
  <Section title="メッセージ">
    <div className="grid grid-cols-3 gap-3">
      {(['queued', 'running', 'done'] as const).map((state) => (
        <Card key={state} className="gap-0 px-4 py-3">
          <span className="text-muted-foreground">{STATE[state].label}</span>
          <b className="text-xl">{counts[state]}</b>
        </Card>
      ))}
    </div>
  </Section>
);

const Events = ({ events }: { events: Overview['events'] }) => (
  <Section title="接続の履歴">
    {events.length === 0 ? (
      <NoRows>まだ接続はありません。</NoRows>
    ) : (
      <DataTable
        rows={events.map((event, n) => ({ ...event, n }))}
        rowKey={(e) => String(e.n)}
        columns={[
          { head: '時刻', cell: (e) => <Short at={e.at} /> },
          { head: '端末', cell: (e) => e.machine },
          { head: '出来事', cell: (e) => CONNECTION[e.kind] },
        ]}
      />
    )}
  </Section>
);

/** コピーした鍵を、画面にも履歴にも残さずに `command` の標準入力へ渡す。Linux はクリップボードの道具が決まっていない */
const PasteCommand = ({ command }: { command: string }) => (
  <>
    <p className="mb-1">macOS：</p>
    <CopyBlock text={`pbpaste | ${command} && pbcopy </dev/null`} />
    <p className="mb-1">Linux：実行してから、鍵をコピーし直して貼り付け、Enter を押します（画面には出ません）。</p>
    <CopyBlock text={`(read -rs KEY && echo "$KEY" | ${command})`} />
  </>
);

const Step = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mb-8">
    <h2 className="mb-3 text-sm font-semibold">{title}</h2>
    {children}
  </section>
);

const ToOverview = () => (
  <p>
    <Link className="underline" to="/admin">
      端末の一覧へ
    </Link>
  </p>
);

/** 作ったキーは、今だけ見せる */
function KeyScreen({ issued }: { issued: Issued }) {
  if (issued.kind === 'admin') {
    return (
      <Page title="管理者の鍵を発行しました">
        <Step title="1. 鍵をコピーする">
          <p className="mb-2 text-destructive">この鍵は今しか表示されません。</p>
          <CopyBlock text={issued.key} />
        </Step>
        <Step title="2. 使う端末に保存する">
          <p className="mb-2">ログイン済みの端末で実行します。</p>
          <PasteCommand command="sympathy admin key" />
        </Step>
        <ToOverview />
      </Page>
    );
  }
  const { name, key, rekeyed } = issued;
  return (
    <Page title={`端末 ${name} ${rekeyed ? 'のキーを再発行しました' : 'を追加しました'}`}>
      <Step title="1. キーをコピーする">
        <p className="mb-2 text-destructive">このキーは今しか表示されません。</p>
        <CopyBlock text={key} />
      </Step>
      <Step title={`2. ${name} にする端末でログインする`}>
        <PasteCommand command={`sympathy login ${location.origin}`} />
      </Step>
      {rekeyed ? (
        <p className="mb-3">前のキーは無効です。ログインすると再接続します。</p>
      ) : (
        <Step title="3. プロジェクトを登録して起動する">
          <CopyBlock text={'sympathy add <フォルダ> --agent claude\nsympathy daemon'} />
        </Step>
      )}
      <ToOverview />
    </Page>
  );
}

function OverviewScreen() {
  const { overview, access } = useLoaderData() as OverviewData;
  const { key: visit } = useLocation();
  const [issued, setIssued] = useState<{ visit: string; value: Issued } | null>(null);
  // 別の URL へ移ったら、キーは捨てる
  // 戻っても出さないように、値ごと捨てる
  if (issued !== null && issued.visit !== visit) setIssued(null);
  const shown = issued?.visit === visit ? issued.value : null;
  const show: Show = (value) => setIssued({ visit, value });
  const dialog = useOutlet(show);
  // モーダルを開いている間は読み直さない
  useRefresh(dialog === null && shown === null ? 10_000 : null);
  if (shown !== null) return <KeyScreen issued={shown} />;
  return (
    <Page title="端末">
      <Machines data={overview} access={access} />
      <Projects data={overview} />
      {overview.adminKeys !== null && <AdminKeys keys={overview.adminKeys} />}
      {overview.counts !== null && <Counts counts={overview.counts} />}
      <Events events={overview.events} />
      {dialog}
    </Page>
  );
}

const useClose = (to = '/admin') => {
  const navigate = useNavigate();
  return () => void navigate(to);
};

const CloseButton = () => (
  <Button asChild variant="outline">
    <Link to="/admin">閉じる</Link>
  </Button>
);

const Footer = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-wrap justify-end gap-2">{children}</div>
);

const Facts = ({ children }: { children: React.ReactNode }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [overflow-wrap:anywhere] [&>dt]:text-muted-foreground">
    {children}
  </dl>
);

/** 送ったキーを受け取る、名前を 1 つ入力するフォーム */
function NameForm({
  action,
  onIssued,
  children,
}: {
  action: string;
  onIssued: (answer: KeyIssued & AdminKeyIssued) => void;
  children: React.ReactNode;
}) {
  const { run, pending, error } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const answer = await post<KeyIssued & AdminKeyIssued>(action, data);
      onIssued(answer);
      return answer;
    });
  };
  return (
    <form className="grid gap-3" onSubmit={submit}>
      <ErrorAlert text={error} />
      <fieldset className="contents" disabled={pending}>
        {children}
      </fieldset>
    </form>
  );
}

function AddMachine() {
  const show = useOutletContext<Show>();
  const close = useClose();
  return (
    <Modal title="端末を追加" open onClose={close}>
      <NameForm
        action="/admin/api/machines"
        onIssued={({ name, key }) => show({ kind: 'machine', name, key, rekeyed: false })}
      >
        <Label htmlFor="name">端末の名前</Label>
        <Input
          id="name"
          name="name"
          placeholder="例: macbook"
          // pattern 属性は v フラグで解釈されるので、文字クラスの中の `-` は逃がす
          pattern={NAME_PATTERN.replace('_-', '_\\-')}
          title="半角の英小文字・数字・_・-（32 文字まで）"
          autoCapitalize="none"
          autoComplete="off"
          required
          autoFocus
        />
        <Muted>半角の英小文字・数字・_・-（32 文字まで）</Muted>
        <Footer>
          <Button type="button" variant="outline" onClick={close}>
            やめる
          </Button>
          <Button type="submit">端末を追加</Button>
        </Footer>
      </NameForm>
    </Modal>
  );
}

/** 端末 1 台の状態と設定。保存すると、開いたまま描き直す */
function MachineSettings() {
  const { machine: m, now } = useLoaderData() as MachineData;
  const show = useOutletContext<Show>();
  const close = useClose();
  return (
    <Modal title={`端末 ${m.name}`} open onClose={close} className="max-h-[85dvh] overflow-y-auto">
      <Facts>
        <dt>状態</dt>
        <dd>
          <LinkBadge link={m.link} />
          {m.lastSeenAt !== null && (
            <span className="text-muted-foreground">（最終応答 {duration(now - m.lastSeenAt)}前）</span>
          )}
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
      </Facts>
      {m.mine && <OwnSettings machine={m} show={show} />}
      <Footer>
        <Button asChild variant="destructive">
          <Link to={`${machinePath(m.name)}/revoke`}>失効…</Link>
        </Button>
        <CloseButton />
      </Footer>
    </Modal>
  );
}

const Setting = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="grid justify-items-start gap-2 border-t pt-3">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
);

/** 持ち主だけが変えられる設定。選んだらすぐ保存する */
function OwnSettings({ machine: m, show }: { machine: MachineView; show: Show }) {
  const { run, pending, error } = useAction();
  const api = `/admin/api/machines/${encodeURIComponent(m.name)}`;
  const save = (path: string, body: Record<string, string>) => void run(() => post(`${api}/${path}`, body));
  const toggle = (field: 'reach' | 'manage', label: string) => (
    <Label className="flex items-center gap-2">
      <Switch
        checked={m[field]}
        disabled={pending}
        aria-label={label}
        onCheckedChange={(on) => save(field, { [field]: on ? 'on' : 'off' })}
      />
      {m[field] ? '許可' : '不可'}
    </Label>
  );
  return (
    <>
      <ErrorAlert text={error} />
      <Setting title="端末のキー">
        <Muted>発行日 {jst(m.keyAt).slice(0, 10)}</Muted>
        <Label htmlFor="days">自動更新</Label>
        <select
          id="days"
          className="h-8 rounded-lg border bg-background px-2 text-sm"
          value={m.rotateDays}
          disabled={pending}
          onChange={(event) => save('rotation', { days: event.target.value })}
        >
          {[...new Set([7, 30, 90, 0, m.rotateDays])].map((days) => (
            <option key={days} value={days}>
              {days === 0 ? 'しない' : `${days} 日ごと`}
            </option>
          ))}
        </select>
        <Confirm
          trigger={
            <Button variant="outline" size="sm">
              キーを再発行…
            </Button>
          }
          title={`端末 ${m.name} のキーを再発行しますか`}
          action={`${api}/rekey`}
          label="再発行する"
          onDone={(result) => {
            const { name, key } = result as KeyIssued;
            show({ kind: 'machine', name, key, rekeyed: true });
          }}
        >
          いまのキーはすぐ無効になり、新しいキーでログインするまで接続できません。この端末が送った未完了の依頼は取り消されます。
        </Confirm>
      </Setting>
      <Setting title="他の端末への依頼">
        {toggle('reach', `${m.name} から他の端末への依頼を許可する`)}
        <Muted>この端末のコマンドやエージェントから、他の端末へ依頼できます。</Muted>
      </Setting>
      <Setting title="ワークスペースの操作">
        {toggle('manage', `${m.name} からワークスペースの操作を許可する`)}
        <Muted>この端末のコマンドから、ワークスペースを作成・設定できます。他の端末への指示も変えられます。</Muted>
      </Setting>
    </>
  );
}

function Revoke() {
  const { name = '' } = useParams();
  const close = useClose(machinePath(name));
  // 失効したら一覧へ移るので、閉じるときに設定へ戻らない
  const revoked = useRef(false);
  return (
    <Confirm
      open
      onClose={() => {
        if (!revoked.current) close();
      }}
      onDone={() => {
        revoked.current = true;
      }}
      title={`端末 ${name} を失効しますか`}
      action={`/admin/api/machines/${encodeURIComponent(name)}/revoke`}
      label="失効する"
    >
      接続を切り、キーを無効にします。{name} の未完了の依頼は取り消されます。元に戻せません。
    </Confirm>
  );
}

/** 依頼の結果。返信があれば成否、なければ配達の状態 */
const Result = ({ state, ok }: { state: MessageState; ok: boolean | null }) => {
  if (ok === null) return <State state={state} />;
  const tone: Tone = ok ? 'ok' : 'bad';
  return <ToneBadge tone={tone}>{ok ? '成功' : '失敗'}</ToneBadge>;
};

/** プロジェクトの詳細：どのワークスペースにいて、最近何を頼まれたか */
function ProjectDetail() {
  const { project: p, usage, now } = useLoaderData() as ProjectData;
  const close = useClose();
  return (
    <Modal title={p.address} open onClose={close} className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <Facts>
        <dt>役割</dt>
        <dd>{p.description === '' ? <Dash /> : p.description}</dd>
        <dt>エージェント</dt>
        <dd>
          {p.agent} <AccessBadge access={p.access} />
        </dd>
        <dt>状態</dt>
        <dd>
          <Work status={p.status} now={now} />
          {p.status !== null && p.status.queued > 0 && (
            <span className="text-muted-foreground">（待ち {p.status.queued} 件）</span>
          )}
        </dd>
        {p.status?.error != null && (
          <>
            <dt>直近のエラー</dt>
            <dd className="text-destructive">{p.status.error}</dd>
          </>
        )}
      </Facts>
      <Setting title="ワークスペース">
        {usage.workspaces.length === 0 ? (
          <Muted>どのワークスペースにも参加していません。</Muted>
        ) : (
          <ul className="grid gap-1">
            {usage.workspaces.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2">
                <Link className="underline" to={chatPath(w.id)}>
                  {w.name}
                </Link>
                {w.readOnly && <ToneBadge tone="off">読み取りのみ</ToneBadge>}
                {w.role !== '' && <span className="text-muted-foreground">{w.role}</span>}
              </li>
            ))}
          </ul>
        )}
      </Setting>
      <Setting title="最近の依頼">
        {usage.recent.length === 0 ? (
          <Muted>ありません。</Muted>
        ) : (
          <ul className="grid w-full gap-2">
            {usage.recent.map((r) => (
              <li key={r.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <Link className="underline" to={`/admin/messages/${r.id}`}>
                    <Short at={r.createdAt} />
                  </Link>
                  <Result state={r.state} ok={r.ok} />
                  <span className="text-muted-foreground">{party(r.from)} から</span>
                </div>
                <p className="[overflow-wrap:anywhere]">{r.excerpt}</p>
              </li>
            ))}
          </ul>
        )}
      </Setting>
      <Footer>
        <CloseButton />
      </Footer>
    </Modal>
  );
}

function AddAdminKey() {
  const show = useOutletContext<Show>();
  const close = useClose();
  // 招待した人には、鍵の画面そのものがない
  if (useOverview().overview.adminKeys === null) return <NotFound />;
  return (
    <Modal title="管理者の鍵を発行" open onClose={close}>
      <NameForm action="/admin/api/admin-keys" onIssued={({ key }) => show({ kind: 'admin', key })}>
        <Label htmlFor="key-name">名前</Label>
        <Input id="key-name" name="name" placeholder="例: macbook" autoComplete="off" required autoFocus />
        <p className="rounded-md bg-warning/10 px-3 py-2">
          <b>この鍵を置いた端末は、管理者と同じ操作ができます。</b>
          手元のエージェントからも実行できます。期限はありません。
        </p>
        <Footer>
          <Button type="button" variant="outline" onClick={close}>
            やめる
          </Button>
          <Button type="submit">発行する</Button>
        </Footer>
      </NameForm>
    </Modal>
  );
}

function RemoveAdminKey() {
  const { id = '' } = useParams();
  const close = useClose();
  const adminKey = useOverview().overview.adminKeys?.find((k) => k.id === id);
  if (adminKey === undefined) return <NotFound />;
  return (
    <Confirm
      open
      onClose={close}
      title={`管理者の鍵 ${adminKey.name} を取り消しますか`}
      action={`/admin/api/admin-keys/${encodeURIComponent(id)}/delete`}
      label="取り消す"
    >
      この鍵では管理できなくなります。この鍵で追加した端末と招待、許可した外部通信は残ります。
    </Confirm>
  );
}

const param = (args: LoaderFunctionArgs, name: string) => encodeURIComponent(args.params[name] ?? '');

export const machineRoutes: RouteObject[] = [
  {
    id: 'overview',
    path: '/admin',
    loader: () => get<OverviewData>('/admin/api'),
    shouldRevalidate: () => true,
    element: <OverviewScreen />,
    children: [
      { path: 'machines', element: <AddMachine /> },
      {
        path: 'machines/:name',
        loader: (args) => get<MachineData>(`/admin/api/machines/${param(args, 'name')}`),
        element: <MachineSettings />,
      },
      {
        path: 'machines/:name/revoke',
        loader: (args) => get(`/admin/api/machines/${param(args, 'name')}/revoke`),
        element: <Revoke />,
      },
      {
        path: 'projects/:machine/:project',
        loader: (args) => get<ProjectData>(`/admin/api/projects/${param(args, 'machine')}/${param(args, 'project')}`),
        element: <ProjectDetail />,
      },
      { path: 'admin-keys', element: <AddAdminKey /> },
      { path: 'admin-keys/:id', element: <RemoveAdminKey /> },
    ],
  },
];
