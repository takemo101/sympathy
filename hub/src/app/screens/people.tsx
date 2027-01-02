// メンバー（人の管理と招待、F20）
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, type RouteObject, useLoaderData, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ActionForm } from '@/components/action-form';
import { ErrorAlert, Muted, Section, ToneBadge } from '@/components/common';
import { CopyBlock } from '@/components/copy-block';
import { DataTable, NoRows } from '@/components/data-table';
import { Page } from '@/components/layout';
import { Confirm, Modal } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { get, post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import type { InviteCreated } from '../../api/people.ts';
import type { Workspace } from '../../chat.ts';
import { shortTime } from '../../format.ts';
import type { PeopleList } from '../../hub-types.ts';
import type { Member } from '../../people.ts';

const personPath = (email: string) => `/admin/people?person=${encodeURIComponent(email)}`;

const WorkspaceChecks = ({ workspaces, chosen }: { workspaces: Workspace[]; chosen: readonly string[] }) => (
  <fieldset className="grid gap-1">
    <legend className="mb-1 font-semibold">使えるワークスペース</legend>
    {workspaces.map((w) => (
      <label key={w.id} className="flex items-center gap-2 [overflow-wrap:anywhere]">
        <input
          type="checkbox"
          name="workspace"
          value={w.id}
          defaultChecked={chosen.includes(w.id)}
          className="size-4 accent-primary"
        />
        <span>{w.name}</span>
      </label>
    ))}
  </fieldset>
);

/** 使えるワークスペースの名前の並び */
const Workspaces = ({ ids, names }: { ids: readonly string[]; names: ReadonlyMap<string, string> }) =>
  ids.length === 0 ? (
    <span className="text-muted-foreground">なし</span>
  ) : (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <ToneBadge key={id} tone="off">
          {names.get(id) ?? '削除済み'}
        </ToneBadge>
      ))}
    </span>
  );

function InviteForm({
  workspaces,
  cancel,
  onLink,
}: {
  workspaces: Workspace[];
  cancel: () => void;
  onLink: (link: string) => void;
}) {
  const { run, pending, error } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const created = await post<InviteCreated>('/admin/api/people/invite', data);
      onLink(created.link);
      return created;
    });
  };
  return (
    <form className="grid gap-3" onSubmit={submit}>
      <ErrorAlert text={error} />
      <WorkspaceChecks workspaces={workspaces} chosen={[]} />
      <p className="rounded-md bg-warning/10 px-3 py-2">
        <b>信頼できる人だけを招待してください。</b>
        招待した人は端末のエージェントに依頼できます。エージェントはプロジェクト外のファイルも読めます。
      </p>
      <Muted>リンクは 1 回限り、7 日間有効です。承認するまで相手は入れません。</Muted>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={cancel}>
          やめる
        </Button>
        <Button type="submit" disabled={pending}>
          招待リンクを作る
        </Button>
      </div>
    </form>
  );
}

/** 1 人の設定を開いた状態。保存すると閉じて、一覧で結果が見える */
function PersonModal({ person, workspaces }: { person: Member; workspaces: Workspace[] }) {
  const navigate = useNavigate();
  return (
    <Modal title={person.name} open onClose={() => void navigate('/admin/people')}>
      <dl className="[overflow-wrap:anywhere]">
        <dt className="text-muted-foreground">メールアドレス</dt>
        <dd>{person.email}</dd>
      </dl>
      <ActionForm
        key={person.email}
        id="person-workspaces"
        action="/admin/api/people/workspaces"
        className="grid gap-2 border-t pt-3"
      >
        <input type="hidden" name="email" value={person.email} />
        <WorkspaceChecks workspaces={workspaces} chosen={person.workspaces} />
        <Muted>外すと、この人の端末も抜け、処理中の依頼は中止されます。</Muted>
      </ActionForm>
      <div className="flex flex-wrap justify-end gap-2">
        <Confirm
          trigger={<Button variant="destructive">招待を外す…</Button>}
          title={`${person.name} さんの招待を外しますか`}
          action="/admin/api/people/remove"
          body={{ email: person.email }}
          label="外す"
        >
          ログインできなくなり、この人の端末は失効します。処理中の依頼は中止され、発言は残ります。
        </Confirm>
        <Button asChild variant="outline">
          <Link to="/admin/people">閉じる</Link>
        </Button>
        <Button type="submit" form="person-workspaces">
          保存
        </Button>
      </div>
    </Modal>
  );
}

/** 作った招待リンク。ハブはハッシュしか持たないので、今だけ出す（端末のキーの画面と同じ作り） */
const InvitedScreen = ({ link }: { link: string }) => (
  <Page title="招待リンクを作りました">
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold">1. 案内文をコピーして、相手に送る</h2>
      <p className="mb-2 text-destructive">このリンクは今しか表示されません。</p>
      <CopyBlock text={`sympathy に招待します。次のリンクを開いて、ログインしてください。\n${link}`} />
    </section>
    <section>
      <h2 className="mb-3 text-sm font-semibold">2. 申し込みを承認する</h2>
      <p className="mb-3">申し込みが届いたら、本人か確かめて「参加の承認待ち」で承認します。</p>
      <Button asChild variant="outline" size="sm">
        <Link to="/admin/people">メンバーに戻る</Link>
      </Button>
    </section>
  </Page>
);

function People() {
  const data = useLoaderData() as PeopleList;
  const [params] = useSearchParams();
  const { key: visit } = useLocation();
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<{ visit: string; link: string } | null>(null);
  const { run, pending, error } = useAction();
  // 別の URL へ移ったら、リンクは値ごと捨てる（戻っても出さない）
  if (invited !== null && invited.visit !== visit) setInvited(null);
  if (invited?.visit === visit) return <InvitedScreen link={invited.link} />;

  const names = new Map(data.workspaces.map((w) => [w.id, w.name]));
  const waiting = data.invites.filter((i) => i.claim !== null);
  const unused = data.invites.filter((i) => i.claim === null);
  const selected = data.people.find((p) => p.email === params.get('person'));
  const decide = (action: 'approve' | 'reject', invite: string) =>
    void run(() => post(`/admin/api/people/${action}`, { invite }));

  return (
    <Page title="メンバー">
      <ErrorAlert text={error} />
      {waiting.length > 0 && (
        <Section title="参加の承認待ち" count={waiting.length}>
          <DataTable
            rows={waiting}
            rowKey={(i) => i.id}
            columns={[
              { head: '名前', cell: (i) => i.claim?.name },
              { head: 'メールアドレス', cell: (i) => i.claim?.email },
              { head: 'ワークスペース', cell: (i) => <Workspaces ids={i.workspaces} names={names} /> },
              {
                head: '操作',
                cell: (i) => (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={pending} onClick={() => decide('approve', i.id)}>
                      承認
                    </Button>
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => decide('reject', i.id)}>
                      断る
                    </Button>
                  </div>
                ),
              },
            ]}
          />
        </Section>
      )}
      <Section
        title="参加している人"
        count={data.people.length}
        tools={
          <Button size="sm" onClick={() => setInviting(true)}>
            <Plus />
            招待する
          </Button>
        }
      >
        {data.people.length === 0 ? (
          <NoRows>まだいません。</NoRows>
        ) : (
          <DataTable
            rows={data.people}
            rowKey={(p) => p.email}
            href={(p) => personPath(p.email)}
            columns={[
              {
                head: '名前',
                cell: (p) => (
                  <Link className="underline" to={personPath(p.email)} title={`${p.name} の設定`}>
                    {p.name}
                  </Link>
                ),
              },
              { head: 'メールアドレス', cell: (p) => p.email },
              { head: '使えるワークスペース', cell: (p) => <Workspaces ids={p.workspaces} names={names} /> },
            ]}
          />
        )}
      </Section>
      {unused.length > 0 && (
        <Section title="未使用の招待" count={unused.length}>
          <DataTable
            rows={unused}
            rowKey={(i) => i.id}
            columns={[
              { head: 'ワークスペース', cell: (i) => <Workspaces ids={i.workspaces} names={names} /> },
              { head: '期限', cell: (i) => shortTime(i.expiresAt), className: 'whitespace-nowrap' },
              {
                head: '操作',
                cell: (i) => (
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => decide('reject', i.id)}>
                    取り消す
                  </Button>
                ),
              },
            ]}
          />
        </Section>
      )}
      <Modal title="招待する" open={inviting} onClose={() => setInviting(false)}>
        {data.workspaces.length === 0 ? (
          <p>招待するには、先にワークスペースを作ります。</p>
        ) : (
          <InviteForm
            workspaces={data.workspaces}
            cancel={() => setInviting(false)}
            onLink={(link) => {
              setInviting(false);
              setInvited({ visit, link });
            }}
          />
        )}
      </Modal>
      {selected !== undefined && <PersonModal person={selected} workspaces={data.workspaces} />}
    </Page>
  );
}

export const peopleRoutes: RouteObject[] = [
  {
    path: '/admin/people',
    loader: ({ request }) => get<PeopleList>(`/admin/api/people${new URL(request.url).search}`),
    element: <People />,
  },
];
