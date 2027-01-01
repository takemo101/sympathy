// 人の管理（管理者）と、招待の申し込み（F20）
import type { Workspace } from '../chat.ts';
import type { Invite, Member } from '../people.ts';
import { Icon } from './icons.tsx';
import { Document, Modal, Page, type Shell } from './layout.tsx';
import { shortTime } from './view-common.tsx';

/** 招待の画面と案内に、必ず出す */
const Warning = () => (
  <p class="warning">
    <b>信頼できる人だけを招待してください。</b>
    招待した人は端末のエージェントに依頼できます。エージェントはプロジェクト外のファイルも読めます。
  </p>
);

const WorkspaceChecks = ({ workspaces, chosen }: { workspaces: Workspace[]; chosen: readonly string[] }) => (
  <fieldset class="picks">
    <legend>使えるワークスペース</legend>
    <div class="choices">
      {workspaces.map((w) => (
        <label class="check">
          <input type="checkbox" name="workspace" value={w.id} checked={chosen.includes(w.id)} />
          <span>{w.name}</span>
        </label>
      ))}
    </div>
  </fieldset>
);

/** 使えるワークスペースの名前の並び */
const Workspaces = ({ ids, names }: { ids: readonly string[]; names: ReadonlyMap<string, string> }) =>
  ids.length === 0 ? (
    <span class="muted">なし</span>
  ) : (
    <span class="chips">
      {ids.map((id) => (
        <span class="badge off">{names.get(id) ?? '削除済み'}</span>
      ))}
    </span>
  );

const InviteModal = ({ workspaces, error }: { workspaces: Workspace[]; error: string | undefined }) => (
  <Modal id="invite" title="招待する" error={error} back="/admin/people">
    {workspaces.length === 0 ? (
      <p>招待するには、先にワークスペースを作ります。</p>
    ) : (
      <form method="post" action="/admin/people/invite">
        <WorkspaceChecks workspaces={workspaces} chosen={[]} />
        <Warning />
        <p class="muted">リンクは 1 回限り、7 日間有効です。承認するまで相手は入れません。</p>
        <div class="modal-actions">
          <button type="button" class="quiet" popovertarget="invite" popovertargetaction="hide">
            やめる
          </button>
          <button type="submit">招待リンクを作る</button>
        </div>
      </form>
    )}
  </Modal>
);

/** 1 人の設定を開いた状態。保存すると閉じて、一覧で結果が見える */
const PersonModal = ({ person, workspaces }: { person: Member; workspaces: Workspace[] }) => (
  <Modal id="person" title={person.name} open back="/admin/people">
    <dl>
      <dt>メールアドレス</dt>
      <dd>{person.email}</dd>
    </dl>
    <section class="setting">
      <form id="person-workspaces" method="post" action="/admin/people/workspaces">
        <input type="hidden" name="email" value={person.email} />
        <WorkspaceChecks workspaces={workspaces} chosen={person.workspaces} />
        <p class="muted">外すと、この人の端末も抜け、処理中の依頼は中止されます。</p>
      </form>
    </section>
    <div class="modal-actions">
      <button type="button" class="quiet remove" popovertarget="remove">
        招待を外す…
      </button>
      <a class="button quiet" href="/admin/people">
        閉じる
      </a>
      <button type="submit" form="person-workspaces">
        保存
      </button>
    </div>
    <Modal id="remove" title={`${person.name} さんの招待を外しますか`}>
      <p>ログインできなくなり、この人の端末は失効します。処理中の依頼は中止され、発言は残ります。</p>
      <form class="modal-actions" method="post" action="/admin/people/remove">
        <input type="hidden" name="email" value={person.email} />
        <button type="button" class="quiet" popovertarget="remove" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit" class="danger">
          外す
        </button>
      </form>
    </Modal>
  </Modal>
);

export interface People {
  readonly people: Member[];
  readonly invites: Invite[];
  readonly workspaces: Workspace[];
}

export const PeoplePage = ({
  shell,
  data,
  selected,
  inviteError,
}: {
  shell: Shell;
  data: People;
  /** 設定を開いている人 */
  selected?: Member | undefined;
  inviteError?: string | undefined;
}) => {
  const names = new Map(data.workspaces.map((w) => [w.id, w.name]));
  const waiting = data.invites.filter((i) => i.claim !== null);
  const unused = data.invites.filter((i) => i.claim === null);
  return (
    <Page shell={shell} here={{ section: 'people' }} title="メンバー" script="ui">
      {waiting.length > 0 && (
        <section>
          <h2>
            参加の承認待ち <span class="badge warn">{waiting.length}</span>
          </h2>
          <table>
            <thead>
              <tr>
                <th>名前</th>
                <th>メールアドレス</th>
                <th>ワークスペース</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {waiting.map((invite) => (
                <tr>
                  <td data-label="名前">{invite.claim?.name}</td>
                  <td data-label="メール">{invite.claim?.email}</td>
                  <td data-label="参加先">
                    <Workspaces ids={invite.workspaces} names={names} />
                  </td>
                  <td data-label="操作">
                    <div class="button-row">
                      <form method="post" action="/admin/people/approve">
                        <input type="hidden" name="invite" value={invite.id} />
                        <button type="submit" class="sm">
                          承認
                        </button>
                      </form>
                      <form method="post" action="/admin/people/reject">
                        <input type="hidden" name="invite" value={invite.id} />
                        <button type="submit" class="quiet sm">
                          断る
                        </button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <div class="section-head">
          <h2>参加している人</h2>
          <button type="button" class="sm" popovertarget="invite">
            <Icon name="plus" />
            招待する
          </button>
        </div>
        {data.people.length === 0 ? (
          <p>まだいません。</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>名前</th>
                <th>メールアドレス</th>
                <th>使えるワークスペース</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((person) => {
                const href = `/admin/people?person=${encodeURIComponent(person.email)}`;
                return (
                  <tr data-href={href}>
                    <td data-label="名前">
                      <a href={href} title={`${person.name} の設定`}>
                        {person.name}
                      </a>
                    </td>
                    <td data-label="メール">{person.email}</td>
                    <td data-label="参加先">
                      <Workspaces ids={person.workspaces} names={names} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {unused.length > 0 && (
        <section>
          <h2>未使用の招待</h2>
          <table>
            <thead>
              <tr>
                <th>ワークスペース</th>
                <th>期限</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {unused.map((invite) => (
                <tr>
                  <td data-label="参加先">
                    <Workspaces ids={invite.workspaces} names={names} />
                  </td>
                  <td class="keep" data-label="期限">
                    {shortTime(invite.expiresAt)}
                  </td>
                  <td data-label="操作">
                    <form method="post" action="/admin/people/reject">
                      <input type="hidden" name="invite" value={invite.id} />
                      <button type="submit" class="quiet sm">
                        取り消す
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <InviteModal workspaces={data.workspaces} error={inviteError} />
      {selected !== undefined && <PersonModal person={selected} workspaces={data.workspaces} />}
    </Page>
  );
};

/** 作った招待リンク。ハブはハッシュしか持たないので、今だけ出す（端末のキーの画面と同じ作り） */
export const InvitePage = ({ shell, link }: { shell: Shell; link: string }) => (
  <Page shell={shell} here={{ section: 'people' }} title="招待リンクを作りました" script="ui">
    <section>
      <h2>1. 案内文をコピーして、相手に送る</h2>
      <p class="bad">このリンクは今しか表示されません。</p>
      <pre class="secret" data-copy>
        {`sympathy に招待します。次のリンクを開いて、ログインしてください。\n${link}`}
      </pre>
    </section>
    <section>
      <h2>2. 申し込みを承認する</h2>
      <p>申し込みが届いたら、本人か確かめて「参加の承認待ち」で承認します。</p>
      <a class="button quiet sm" href="/admin/people">
        メンバーに戻る
      </a>
    </section>
  </Page>
);

/** 招待された人が開く画面。まだメンバーではないので、移動先は出さない */
export const JoinPage = ({ nonce, action, email }: { nonce: string; action: string; email: string }) => (
  <Document nonce={nonce} title="sympathy への招待">
    <main class="standalone">
      <p class="brand">sympathy</p>
      <h1>招待されています</h1>
      <p class="muted">{email} で申し込みます。管理者の承認後に使えます。</p>
      <form class="stack" method="post" action={action}>
        <div>
          <label for="join-name">表示する名前</label>
          <input id="join-name" name="name" maxlength={40} required autofocus />
        </div>
        <button type="submit">参加を申し込む</button>
      </form>
    </main>
  </Document>
);
