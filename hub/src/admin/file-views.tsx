// ファイルの一覧の画面：使用量・共有ファイルの節・添付ファイル
import { LIMITS, OWNER } from '../../../shared/protocol.ts';
import { expiresAt, type FileList } from '../files.ts';
import { formatSize } from '../format.ts';
import type { Scope } from '../hub-types.ts';
import { formatAddress } from '../store-types.ts';
import { DataTable, NoRows, RemoveButton } from './data-table.tsx';
import { FileLink } from './file-link.tsx';
import { Icon } from './icons.tsx';
import type { Shell } from './layout.tsx';
import { ConfirmForm, Modal } from './modal.tsx';
import { filePath, scopeQuery } from '../paths.ts';
import { ScopedPage } from './scope.tsx';
import { SharedSection, type SharedView } from './shared-views.tsx';
import { jst } from './view-common.tsx';

const total = (files: readonly { size: number }[]): string => formatSize(files.reduce((sum, f) => sum + f.size, 0));

export const FilesPage = ({
  shell,
  data,
  scope,
  shared,
}: {
  shell: Shell;
  data: FileList;
  scope: Scope | null;
  /** 絞り込んだワークスペースの共有ファイル。全体の一覧では null */
  shared: SharedView | null;
}) => (
  <ScopedPage shell={shell} view="files" scope={scope} script="ui">
    <section>
      <p>
        使用量 <b>{formatSize(data.used)}</b> / {formatSize(LIMITS.storage)}
        <span class="muted">（全体の合計）</span>
      </p>
      <meter min="0" max={String(LIMITS.storage)} value={String(data.used)} aria-label="保管の使用量" />
      <p class="muted">
        {shared === null
          ? '共有ファイルは、ワークスペースを選ぶと表示します。'
          : `この範囲：共有ファイル ${shared.files.length} 件（${total(shared.files)}）・添付ファイル ${data.files.length} 件（${total(data.files)}）`}
      </p>
    </section>
    {scope !== null && shared !== null && (
      <SharedSection shell={shell} workspace={scope.workspace} session={scope.session} shared={shared} />
    )}
    <section>
      <div class="section-head">
        <div>
          <h2>
            添付ファイル<span class="count">{data.files.length}</span>
          </h2>
          <p class="muted">発言に添えたファイルです。{LIMITS.fileDays} 日で自動的に削除されます。</p>
        </div>
      </div>
      {data.files.length === 0 ? (
        <NoRows>
          {scope === null ? '保管しているファイルはありません。' : 'この範囲の発言に添えられたファイルはありません。'}
        </NoRows>
      ) : (
        <DataTable heads={['名前', '大きさ', '送り主', '削除される日', '操作']}>
          {data.files.map((file) => {
            const from = formatAddress(file.uploader);
            return (
              <tr>
                <td data-label="名前">
                  <FileLink id={file.id} name={file.name} size={file.size} class="file-name">
                    <Icon name="clip" />
                    {file.name}
                  </FileLink>
                </td>
                <td class="nowrap" data-label="大きさ">
                  {formatSize(file.size)}
                </td>
                <td data-label="送り主">{from === OWNER ? (shell.viewer.team ? '画面から' : 'あなた') : from}</td>
                <td class="nowrap" data-label="削除される日">
                  {jst(expiresAt(file)).slice(0, 10)}
                </td>
                <td data-label="操作">
                  {shell.viewer.admin && (
                    <div class="button-row">
                      <RemoveButton target={`delete-${file.id}`} name={file.name} />
                    </div>
                  )}
                  <Modal id={`delete-${file.id}`} title="このファイルを削除しますか">
                    <p>{file.name} を削除します。元に戻せません。</p>
                    <ConfirmForm
                      action={`${filePath(file.id)}/delete${scopeQuery(scope)}`}
                      cancel={{ target: `delete-${file.id}` }}
                      label="削除する"
                    />
                  </Modal>
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}
    </section>
  </ScopedPage>
);
