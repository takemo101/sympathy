// 人の管理（管理者）と、招待の申し込み（F20）
import type { Workspace } from '../chat.ts';
import type { Invite, Member } from '../people.ts';
import { Document, Modal, Page, type Shell } from './layout.tsx';

/** 招待の画面と案内に、必ず出す */
const WARNING =
  '招待した人は、参加させた端末のエージェントに依頼できます。エージェントは、その端末のプロジェクトの外のファイルも読めるので、信頼できる人だけを招待してください。';

const WorkspaceChecks = ({ workspaces, chosen }: { workspaces: Workspace[]; chosen: readonly string[] }) => (
  <div class="choices">
    {workspaces.map((w) => (
      <label class="check">
        <input type="checkbox" name="workspace" value={w.id} checked={chosen.includes(w.id)} />
        <span>{w.name}</span>
      </label>
    ))}
  </div>
);

export const PeoplePage = ({
  shell,
  data,
}: {
  shell: Shell;
  data: { people: Member[]; invites: Invite[]; workspaces: Workspace[] };
}) => {
  const named = new Map(data.workspaces.map((w) => [w.id, w.name]));
  const names = (ids: readonly string[]) => ids.map((id) => named.get(id) ?? '（削除済み）').join('、') || 'なし';
  const waiting = data.invites.filter((i) => i.claim !== null);
  const open = data.invites.filter((i) => i.claim === null);
  return (
    <Page shell={shell} here={{ section: 'people' }} title="メンバー">
      {waiting.length > 0 && (
        <section>
          <h2>参加の承認待ち</h2>
          <ul class="plain recent">
            {waiting.map((invite) => (
              <li>
                <b>{invite.claim?.name}</b>
                <span class="muted">
                  {invite.claim?.email}・{names(invite.workspaces)}
                </span>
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
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>招待する</h2>
        {data.workspaces.length === 0 ? (
          <p class="muted">先にワークスペースを作ります。</p>
        ) : (
          <form method="post" action="/admin/people/invite">
            <p class="bad">{WARNING}</p>
            <WorkspaceChecks workspaces={data.workspaces} chosen={[]} />
            <button type="submit">招待リンクを作る</button>
          </form>
        )}
        {open.map((invite) => (
          <form class="button-row" method="post" action="/admin/people/reject">
            <input type="hidden" name="invite" value={invite.id} />
            <span class="muted">未使用の招待：{names(invite.workspaces)}</span>
            <button type="submit" class="quiet sm">
              取り消す
            </button>
          </form>
        ))}
      </section>
      <section>
        <h2>参加している人</h2>
        {data.people.length === 0 ? (
          <p class="muted">まだいません。</p>
        ) : (
          data.people.map((person, i) => (
            <fieldset class="rule">
              <legend>
                {person.name} <small class="muted">{person.email}</small>
              </legend>
              <form method="post" action="/admin/people/workspaces">
                <input type="hidden" name="email" value={person.email} />
                <WorkspaceChecks workspaces={data.workspaces} chosen={person.workspaces} />
                <div class="button-row">
                  <button type="submit" class="quiet sm">
                    使えるワークスペースを保存
                  </button>
                  <button type="button" class="quiet sm remove" popovertarget={`remove-${i}`}>
                    招待を外す…
                  </button>
                </div>
              </form>
              <Modal id={`remove-${i}`} title={`${person.name} さんの招待を外しますか`}>
                <p>画面に入れなくなり、この人の端末は失効にします。処理中の依頼は止めます。発言は残ります。</p>
                <form class="modal-actions" method="post" action="/admin/people/remove">
                  <input type="hidden" name="email" value={person.email} />
                  <button type="button" class="quiet" popovertarget={`remove-${i}`} popovertargetaction="hide">
                    やめる
                  </button>
                  <button type="submit" class="danger">
                    外す
                  </button>
                </form>
              </Modal>
            </fieldset>
          ))
        )}
      </section>
    </Page>
  );
};

/** 作った招待リンク。ハブはハッシュしか持たないので、今だけ出す */
export const InvitePage = ({ shell, link }: { shell: Shell; link: string }) => (
  <Page shell={shell} here={{ section: 'people' }} title="招待リンクを作りました" script="ui">
    <section>
      <p>次の文をコピーして、招待する人に送ってください。リンクは 1 回だけ、7 日間使えます。今だけ表示します。</p>
      <pre class="secret" data-copy>
        {`sympathy に招待します。次のリンクを開いて、ログインしてください。\n${link}`}
      </pre>
      <p class="bad">{WARNING}</p>
      <p class="muted">相手がリンクを開くと「メンバー」の画面に出るので、本人か確かめて承認してください。</p>
      <p>
        <a class="button quiet sm" href="/admin/people">
          メンバーに戻る
        </a>
      </p>
    </section>
  </Page>
);

/** 招待された人が開く画面。まだメンバーではないので、移動先は出さない */
export const JoinPage = ({ nonce, action, email }: { nonce: string; action: string; email: string }) => (
  <Document nonce={nonce} title="sympathy への招待">
    <main class="standalone">
      <p class="brand">sympathy</p>
      <h1>招待されています</h1>
      <p class="muted">{email} で参加を申し込みます。管理者が確かめると、使えるようになります。</p>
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
