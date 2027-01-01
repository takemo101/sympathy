// 共有ファイル（F31）：ワークスペースの「ファイル」の節（一覧・追加・新しい版・版の一覧・削除）

import { LIMITS } from '../../../shared/protocol.ts';
import type { SharedFile, SharedVersion } from '../hub-types.ts';
import { formatSize } from '../size.ts';
import { Alert } from './chat-common.tsx';
import { Icon } from './icons.tsx';
import { Modal, type Shell, scopeQuery } from './layout.tsx';
import { shortTime } from './view-common.tsx';

export interface SharedView {
  readonly files: readonly SharedFile[];
  /** 版の一覧を開いている共有ファイル */
  readonly history: { readonly name: string; readonly versions: readonly SharedVersion[] } | null;
  /** 保存を断られた理由 */
  readonly error: string | null;
}

/** 上げるのはブラウザのスクリプト：ファイルを `/admin/files` に上げてから、ID を載せて送る */
const Upload = ({ id, action, file }: { id: string; action: string; file: SharedFile | null }) => (
  <Modal id={id} title={file === null ? '共有ファイルを追加' : `${file.name} の新しい版`}>
    <form method="post" action={action} data-shared={file === null ? 'new' : 'version'}>
      <input type="hidden" name="name" value={file?.name ?? ''} />
      <input type="hidden" name="base" value={file?.version ?? ''} />
      <input type="hidden" name="file" />
      <label for={`${id}-file`}>ファイル</label>
      <input id={`${id}-file`} type="file" required />
      <p class="muted">
        {file === null ? 'ファイルの名前が、そのまま共有ファイルの名前になります。' : '名前は変わりません。'}
        {LIMITS.file / 1024 / 1024}MB まで。
      </p>
      <p class="bad" role="alert" hidden />
      <div class="modal-actions">
        <button type="button" class="quiet" popovertarget={id} popovertargetaction="hide">
          やめる
        </button>
        <button type="submit">{file === null ? '追加' : 'アップロード'}</button>
      </div>
    </form>
  </Modal>
);

export const SharedSection = ({
  shell,
  workspace,
  session,
  shared,
}: {
  shell: Shell;
  workspace: string;
  /** 絞り込み中のセッション。操作の後に、同じ画面へ戻る */
  session: string | null;
  shared: SharedView;
}) => {
  const query = scopeQuery({ workspace, session });
  const { history } = shared;
  return (
    <section>
      <div class="section-head">
        <h2>共有ファイル</h2>
        <button type="button" class="sm" popovertarget="add-shared">
          <Icon name="plus" />
          追加
        </button>
      </div>
      <Alert text={shared.error ?? undefined} />
      <p class="muted">
        依頼の本文に <code>#名前</code> と書くと、最新の版を添えます。消すまで残り、直近の {LIMITS.sharedVersions}{' '}
        版を保管します。
      </p>
      {shared.files.length === 0 ? (
        <p>このワークスペースの共有ファイルは、まだありません。</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>名前</th>
              <th>版</th>
              <th>更新した人</th>
              <th>更新</th>
              <th>大きさ</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {shared.files.map((file, i) => (
              <tr>
                <td data-label="名前">
                  <a href={`/admin/files/${encodeURIComponent(file.fileId)}`} download={file.name}>
                    {file.name}
                  </a>
                </td>
                <td class="keep" data-label="版">
                  {file.version}
                </td>
                <td data-label="更新した人">{file.by}</td>
                <td class="nowrap" data-label="更新">
                  {shortTime(file.updatedAt)}
                </td>
                <td class="nowrap" data-label="大きさ">
                  {formatSize(file.size)}
                </td>
                <td data-label="操作">
                  <div class="button-row">
                    <button type="button" class="quiet sm" popovertarget={`shared-version-${i}`}>
                      新しい版
                    </button>
                    <a
                      class="button ghost sm"
                      href={`/admin/files${query}&${new URLSearchParams({ history: file.name })}`}
                    >
                      版の一覧
                    </a>
                    {shell.viewer.admin && (
                      <button type="button" class="quiet sm remove" popovertarget={`shared-delete-${i}`}>
                        <Icon name="trash" />
                        削除…
                      </button>
                    )}
                  </div>
                  <Upload id={`shared-version-${i}`} action={`/admin/shared${query}`} file={file} />
                  {shell.viewer.admin && (
                    <Modal id={`shared-delete-${i}`} title="この共有ファイルを削除しますか">
                      <p>{file.name} のすべての版を削除します。元に戻せません。</p>
                      <form class="modal-actions" method="post" action={`/admin/shared/delete${query}`}>
                        <input type="hidden" name="name" value={file.name} />
                        <button
                          type="button"
                          class="quiet"
                          popovertarget={`shared-delete-${i}`}
                          popovertargetaction="hide"
                        >
                          やめる
                        </button>
                        <button class="danger" type="submit">
                          削除する
                        </button>
                      </form>
                    </Modal>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Upload id="add-shared" action={`/admin/shared${query}`} file={null} />
      {history !== null && (
        <Modal id="shared-history" title={`${history.name} の版`} open back={`/admin/files${query}`}>
          {history.versions.length === 0 ? (
            <p>このファイルは削除されたか、存在しません。</p>
          ) : (
            <ul class="plain">
              {history.versions.map((v) => (
                <li>
                  <a href={`/admin/files/${encodeURIComponent(v.fileId)}`} download={history.name}>
                    版 {v.version}
                  </a>
                  <span class="muted">
                    {v.by}・{shortTime(v.at)}・{formatSize(v.size)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </section>
  );
};
