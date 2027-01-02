import { LIMITS, OWNER } from '../../../shared/protocol.ts';
import { expiresAt, type FileList, previewKind } from '../files.ts';
import { formatSize } from '../format.ts';
import type { Scope, ShownFile } from '../hub-types.ts';
import { formatAddress } from '../store-types.ts';
import { DataTable, NoRows } from './data-table.tsx';
import { FileLink } from './file-link.tsx';
import { Icon } from './icons.tsx';
import type { Shell } from './layout.tsx';
import { Cancel, Modal } from './modal.tsx';
import { filePath, scopeQuery, viewPath } from './paths.ts';
import { ScopedPage } from './scope.tsx';
import { SharedSection, type SharedView } from './shared-views.tsx';
import { jst } from './view-common.tsx';

const Preview = ({ file }: { file: ShownFile }) => {
  const kind = previewKind(file.type);
  if (kind === 'image') {
    return (
      <a href={viewPath(file.id)} target="_blank" rel="noopener">
        <img src={filePath(file.id)} alt={file.name} loading="lazy" />
      </a>
    );
  }
  if (kind === 'video') {
    // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
    return <video src={filePath(file.id)} controls preload="metadata" playsinline />;
  }
  // biome-ignore lint/a11y/useMediaCaption: 同上
  if (kind === 'audio') return <audio src={filePath(file.id)} controls preload="metadata" />;
  return null;
};

/** 名前・版・大きさを 1 つにまとめた札。入力欄の添付と同じ見た目で、押すと開く（見られないものは保存） */
const Chip = ({ file }: { file: ShownFile }) => {
  const shared = file.version !== undefined;
  const label = (
    <>
      {shared ? <i aria-hidden="true">#</i> : <Icon name="clip" />}
      <span>{file.name}</span>
      <small>
        {shared && `版 ${file.version}・`}
        {file.deleted ? '削除済み' : formatSize(file.size)}
      </small>
    </>
  );
  const kind = shared ? 'chip ref' : 'chip';
  return file.deleted ? (
    <span class={`${kind} gone`}>{label}</span>
  ) : (
    <FileLink id={file.id} name={file.name} size={file.size} class={kind}>
      {label}
    </FileLink>
  );
};

/** 発言の添付。`preview` は、画像・映像・音声を読み込める画面（会話）だけ */
export const Attachments = ({ files, preview }: { files: readonly ShownFile[]; preview: boolean }) => {
  const shows = (file: ShownFile) => preview && !file.deleted && previewKind(file.type) !== null;
  const media = files.filter(shows);
  const others = files.filter((file) => !shows(file));
  return (
    <>
      {/* 見えるものは大きさが違うので、札だけの行と分ける */}
      {media.length > 0 && (
        <ul class="files media">
          {media.map((file) => (
            <li>
              <Preview file={file} />
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul class="files">
          {others.map((file) => (
            <li>
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
};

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
                      <button
                        type="button"
                        class="ghost sm square remove"
                        popovertarget={`delete-${file.id}`}
                        aria-label={`${file.name} を削除`}
                        title="削除…"
                      >
                        <Icon name="trash" />
                      </button>
                    </div>
                  )}
                  <Modal id={`delete-${file.id}`} title="このファイルを削除しますか">
                    <p>{file.name} を削除します。元に戻せません。</p>
                    <form
                      class="modal-actions"
                      method="post"
                      action={`${filePath(file.id)}/delete${scopeQuery(scope)}`}
                    >
                      <Cancel target={`delete-${file.id}`} />
                      <button class="danger" type="submit">
                        削除する
                      </button>
                    </form>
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
