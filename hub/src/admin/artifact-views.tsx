// 共有アーティファクトの画面（F21）：ワークスペースの一覧・1 件の表示・発言からの保存

import { LIMITS } from '../../../shared/protocol.ts';
import { ARTIFACT_NAME_MAX, type Artifact } from '../artifacts.ts';
import { UNTITLED } from '../chat.ts';
import type { ArtifactPageData } from '../hub-types.ts';
import { DataTable, NoRows } from './data-table.tsx';
import { Icon } from './icons.tsx';
import { Document, Page, type Shell } from './layout.tsx';
import { Cancel, Modal } from './modal.tsx';
import { scopeName, Tabs } from './scope.tsx';
import { Alert, shortTime } from './view-common.tsx';

const accept = '.html,.htm,text/html';
const limit = `${LIMITS.artifact / 1_000_000}MB までの HTML ファイル 1 つ。`;

const Upload = ({
  id,
  workspace,
  artifact,
  error,
}: {
  id: string;
  workspace: string;
  /** 版を足す先。新しく作るなら null */
  artifact: Artifact | null;
  error?: string | undefined;
}) => (
  <Modal
    id={id}
    title={artifact === null ? 'アーティファクトを追加' : '新しい版をアップロード'}
    error={error}
    back={`/admin/artifacts?workspace=${workspace}`}
  >
    <form method="post" action="/admin/artifacts" enctype="multipart/form-data">
      <input type="hidden" name="workspace" value={workspace} />
      {artifact === null ? (
        <>
          <label for={`${id}-name`}>名前</label>
          <input
            id={`${id}-name`}
            name="name"
            placeholder="例: 公開までのチェックリスト"
            maxlength={ARTIFACT_NAME_MAX}
            required
          />
        </>
      ) : (
        <input type="hidden" name="id" value={artifact.id} />
      )}
      <label for={`${id}-file`}>ファイル</label>
      <input id={`${id}-file`} name="file" type="file" accept={accept} required />
      <p class="muted">{limit}</p>
      <div class="modal-actions">
        <Cancel target={id} />
        <button type="submit">{artifact === null ? '追加' : 'アップロード'}</button>
      </div>
    </form>
  </Modal>
);

export const ArtifactsPage = ({
  shell,
  workspace,
  artifacts,
  error,
}: {
  shell: Shell;
  workspace: string;
  artifacts: Artifact[];
  error: string | null;
}) => {
  const scope = { workspace, session: null };
  return (
    <Page
      shell={shell}
      here={{ section: 'chat', workspace }}
      title={scopeName(shell.nav, scope) ?? 'アーティファクト'}
      tools={<Tabs scope={scope} view="artifacts" />}
      // 行のどこを押しても開く
      script="ui"
    >
      <section>
        <div class="section-head">
          <h2>
            アーティファクト<span class="count">{artifacts.length}</span>
          </h2>
          <button type="button" class="sm" popovertarget="add-artifact">
            <Icon name="plus" />
            追加
          </button>
        </div>
        {artifacts.length === 0 ? (
          <NoRows>まだありません。エージェントに「公開して」と頼むか、HTML ファイルを追加します。</NoRows>
        ) : (
          <DataTable heads={['名前', '版', '更新']}>
            {artifacts.map((a) => (
              <tr data-href={`/admin/artifacts/${a.id}`}>
                <td data-label="名前">
                  <a href={`/admin/artifacts/${a.id}`}>{a.name}</a>
                </td>
                <td class="keep" data-label="版">
                  <span class="badge">版 {a.version}</span>
                </td>
                <td class="keep" data-label="更新">
                  {shortTime(a.updatedAt)}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>
      <Upload id="add-artifact" workspace={workspace} artifact={null} error={error ?? undefined} />
    </Page>
  );
};

/** アプリが頼んだ操作を、本人が確かめる画面（F25）。開くのと押した後は、スクリプトが行う */
const ActionDialogs = ({
  made,
  members,
  sessions,
  session,
}: Pick<ArtifactPageData, 'members' | 'sessions' | 'session'> & { made: string }) => (
  <>
    <Modal id="artifact-send" title="エージェントに送りますか">
      <p class="muted">このアプリが用意した内容です。確かめて、必要なら直してから送ってください。</p>
      {members.length === 0 ? (
        <p>ワークスペースに参加者がいません。</p>
      ) : (
        <fieldset class="picks">
          <legend>宛先</legend>
          <div class="choices">
            {members.map((address) => (
              <label class="check">
                <input type="checkbox" name="to" value={address} />
                <span>{address}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label for="send-session">セッション</label>
      <select id="send-session" data-made={made}>
        <option value="">新しく作る</option>
        {sessions.map((s) => (
          <option value={s.id} selected={s.id === session}>
            {s.title === '' ? UNTITLED : s.title}
          </option>
        ))}
      </select>
      <label for="send-body">内容</label>
      <textarea id="send-body" rows={8} data-read />
      <p class="muted" data-count />
      <p class="bad" data-failed role="alert" />
      <div class="modal-actions">
        <Cancel target="artifact-send" />
        <button type="button" data-confirm>
          送る
        </button>
      </div>
    </Modal>
    <Modal id="artifact-save" title="ファイルを保存しますか">
      <p data-name />
      <div class="modal-actions">
        <Cancel target="artifact-save" />
        <button type="button" data-confirm>
          保存
        </button>
      </div>
    </Modal>
    <Modal id="artifact-file" title="共有ファイルに保存しますか">
      <p class="muted">このアプリが用意した内容を、あなたの保存として、このワークスペースの共有ファイルに置きます。</p>
      <p>
        <b data-name /> <span data-size />
      </p>
      <p data-version />
      <p class="muted" data-note />
      <pre class="link-target" data-preview />
      <p class="bad" data-failed role="alert" />
      <div class="modal-actions">
        <Cancel target="artifact-file" />
        <button type="button" data-confirm>
          保存
        </button>
      </div>
    </Modal>
    <Modal id="artifact-open" title="このリンクを開きますか">
      <p class="muted">このアプリが指定した先です。新しいタブで開きます。</p>
      <p>
        開く先: <b data-host />
      </p>
      <pre class="link-target" data-url />
      <div class="modal-actions">
        <Cancel target="artifact-open" />
        <button type="button" data-confirm>
          開く
        </button>
      </div>
    </Modal>
  </>
);

/** 通信を止めた知らせと、アプリの枠。`admin` は、この画面から許可できるか（モーダルの中では、できない） */
const AppFrame = ({
  artifact,
  version,
  admin,
  embedded = false,
}: {
  artifact: Artifact;
  version: number;
  admin: boolean;
  embedded?: boolean;
}) => {
  const path = `/admin/artifacts/${artifact.id}`;
  return (
    <>
      {artifact.network !== version && (
        // 枠が通信を止められたら、スクリプトが出す
        <div class="blocked-notice" role="alert" data-blocked hidden>
          <p>
            <b>このアプリの外部通信を止めています。</b>
            <span data-hosts />
            {!admin && ' 使うには、管理者に許可を依頼してください。'}
            {admin && embedded && ' 許可は「ページで開く」から行えます。'}
          </p>
          {admin && !embedded && (
            <button type="button" class="sm" popovertarget="network">
              許可する…
            </button>
          )}
        </div>
      )}
      {/* 枠はスクリプトが作る：状態の橋渡しを、読み込みより先に用意する */}
      <div
        class="artifact"
        data-artifact
        data-version={version}
        data-frame={`${path}/frame?v=${version}`}
        data-state={`${path}/state`}
      >
        <noscript>表示には JavaScript が必要です。</noscript>
      </div>
    </>
  );
};

/** 会話の画面のモーダルに出す、アプリだけの文書。版の切り替えや管理は、ページにある */
export const ArtifactEmbed = ({
  nonce,
  admin,
  artifact,
  members,
  sessions,
  session,
}: Pick<ArtifactPageData, 'artifact' | 'members' | 'sessions' | 'session'> & { nonce: string; admin: boolean }) => (
  <Document nonce={nonce} title={artifact.name} script="artifact">
    <div class="embed fill">
      <AppFrame artifact={artifact} version={artifact.version} admin={admin} embedded />
      <ActionDialogs made={artifact.name} members={members} sessions={sessions} session={session} />
    </div>
  </Document>
);

export const ArtifactPage = ({
  shell,
  artifact,
  versions,
  members,
  sessions,
  session,
  version,
}: ArtifactPageData & {
  shell: Shell;
  version: number;
}) => {
  const scope = { workspace: artifact.workspace, session: null };
  const path = `/admin/artifacts/${artifact.id}`;
  return (
    <Page
      shell={shell}
      here={{ section: 'chat', workspace: artifact.workspace }}
      title={artifact.name}
      tools={<Tabs scope={scope} view="artifacts" />}
      script="artifact"
      fill
    >
      <div class="artifact-bar">
        <form method="get" action={path} data-autosubmit>
          <select name="v" aria-label="版">
            {versions.map((v) => (
              <option value={v.version} selected={v.version === version}>
                版 {v.version}（{v.by}・{shortTime(v.at)}）
              </option>
            ))}
          </select>
          <button type="submit" class="quiet sm">
            表示
          </button>
        </form>
        <button type="button" class="quiet sm" popovertarget="add-version">
          新しい版
        </button>
        {artifact.network !== null && (
          <span class="badge warn">
            {artifact.network === version ? '外部通信を許可中' : `版 ${artifact.network} は外部通信を許可中`}
          </span>
        )}
        {shell.viewer.admin &&
          (artifact.network === version ? (
            <form method="post" action={`${path}/network`}>
              <input type="hidden" name="version" value={version} />
              <button type="submit" class="quiet sm">
                許可を取り消す
              </button>
            </form>
          ) : (
            <button type="button" class="quiet sm" popovertarget="network">
              外部通信を許可…
            </button>
          ))}
        {shell.viewer.admin && (
          <button type="button" class="quiet sm remove" popovertarget="delete">
            <Icon name="trash" />
            削除…
          </button>
        )}
      </div>
      <AppFrame artifact={artifact} version={version} admin={shell.viewer.admin} />
      <Upload id="add-version" workspace={artifact.workspace} artifact={artifact} />
      <ActionDialogs made={artifact.name} members={members} sessions={sessions} session={session} />
      {shell.viewer.admin && (
        <Modal id="network" title={`版 ${version} に外部通信を許可しますか`}>
          <p class="warning">
            <b>この版は、どの HTTPS の相手にも通信できるようになります。</b>
            共有の値や表の内容、このワークスペースの共有ファイルの中身も、外へ送れます。中身を確かめてから許可してください。
          </p>
          <p class="muted">許可はこの版だけです。新しい版には引き継ぎません。</p>
          <p>
            <a href={`${path}/source?v=${version}`} target="_blank" rel="noopener">
              この版の HTML を見る
            </a>
          </p>
          <form class="modal-actions" method="post" action={`${path}/network`}>
            <input type="hidden" name="version" value={version} />
            <input type="hidden" name="allow" value="on" />
            <Cancel target="network" />
            <button type="submit">許可する</button>
          </form>
        </Modal>
      )}
      {shell.viewer.admin && (
        <Modal id="delete" title="このアーティファクトを削除しますか">
          <p>「{artifact.name}」のすべての版とデータを削除します。元に戻せません。</p>
          <form class="modal-actions" method="post" action={`${path}/delete`}>
            <Cancel target="delete" />
            <button type="submit" class="danger">
              削除する
            </button>
          </form>
        </Modal>
      )}
    </Page>
  );
};

export const SaveArtifactPage = ({
  shell,
  source,
  artifacts,
  error,
}: {
  shell: Shell;
  source: { message: string; n: number; title: string };
  artifacts: Artifact[];
  error: string | null;
}) => (
  <Page shell={shell} here={{ section: 'chat' }} title="アーティファクトに保存">
    <section class="narrow">
      <Alert text={error} />
      <form class="stack" method="post" action="/admin/artifacts/from-message">
        <input type="hidden" name="message" value={source.message} />
        <input type="hidden" name="n" value={source.n} />
        {artifacts.length > 0 && (
          <div>
            <label for="save-to">保存先</label>
            <select id="save-to" name="id">
              <option value="">新しく作る</option>
              {artifacts.map((a) => (
                <option value={a.id}>{a.name} の新しい版</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label for="save-name">名前（新しく作るとき）</label>
          <input id="save-name" name="name" value={source.title} maxlength={ARTIFACT_NAME_MAX} />
        </div>
        <button type="submit">保存</button>
      </form>
    </section>
  </Page>
);
