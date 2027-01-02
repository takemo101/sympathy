// 共有アーティファクトの画面（F21）：ワークスペースの一覧・1 件の表示・発言からの保存

import { ARTIFACT_SIZE } from '../../../shared/limit-text.ts';
import { ARTIFACT_NAME_MAX, type Artifact } from '../artifacts.ts';
import type { ArtifactPageData } from '../hub-types.ts';
import { ActionDialogs, AppFrame } from './artifact-app-views.tsx';
import { DataTable, NoRows } from './data-table.tsx';
import { Icon } from './icons.tsx';
import { Page, type Shell } from './layout.tsx';
import { Cancel, ConfirmForm, Modal } from './modal.tsx';
import { artifactPath, artifactsPath } from '../paths.ts';
import { scopeName, Tabs } from './scope.tsx';
import { Alert, shortTime } from './view-common.tsx';

const accept = '.html,.htm,text/html';
const limit = `${ARTIFACT_SIZE} までの HTML ファイル 1 つ。`;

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
    back={artifactsPath(workspace)}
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
              <tr data-href={artifactPath(a.id)}>
                <td data-label="名前">
                  <a href={artifactPath(a.id)}>{a.name}</a>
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
  const path = artifactPath(artifact.id);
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
          <ConfirmForm action={`${path}/delete`} cancel={{ target: 'delete' }} label="削除する" />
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
