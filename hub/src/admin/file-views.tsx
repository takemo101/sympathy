import { LIMITS, OWNER } from '../../../shared/protocol.ts';
import { expiresAt, type FileList, previewKind } from '../files.ts';
import type { Scope, ShownFile } from '../hub-types.ts';
import { formatSize } from '../size.ts';
import { formatAddress } from '../store-types.ts';
import { Icon } from './icons.tsx';
import { Modal, Page, ScopeFilter, type Shell, scopeName, scopeQuery, Tabs } from './layout.tsx';
import { SharedSection, type SharedView } from './shared-views.tsx';
import { jst } from './view-common.tsx';

const url = (id: string): string => `/admin/files/${encodeURIComponent(id)}`;

const Preview = ({ file }: { file: ShownFile }) => {
  const kind = previewKind(file.type);
  if (kind === 'image') {
    return (
      <a href={url(file.id)} target="_blank" rel="noopener">
        <img src={url(file.id)} alt={file.name} loading="lazy" />
      </a>
    );
  }
  if (kind === 'video') {
    // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
    return <video src={url(file.id)} controls preload="metadata" playsinline />;
  }
  // biome-ignore lint/a11y/useMediaCaption: 同上
  if (kind === 'audio') return <audio src={url(file.id)} controls preload="metadata" />;
  return null;
};

/** 名前・版・大きさを 1 つにまとめた札。入力欄の添付と同じ見た目で、押すと保存する */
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
    <a class={kind} href={url(file.id)} download={file.name}>
      {label}
    </a>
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
  <Page
    shell={shell}
    here={{ section: 'files' }}
    title={scopeName(shell.nav, scope) ?? 'ファイル'}
    tools={scope === null ? undefined : <Tabs scope={scope} view="files" />}
    script="ui"
  >
    <ScopeFilter nav={shell.nav} path="/admin/files" scope={scope} />
    <section>
      <p>
        使用量 <b>{formatSize(data.used)}</b> / {formatSize(LIMITS.storage)}（添付ファイルは {LIMITS.fileDays}{' '}
        日で削除されます）
      </p>
      {scope !== null && (
        <p class="muted">
          この範囲のファイル：{data.files.length} 件・{formatSize(data.files.reduce((sum, f) => sum + f.size, 0))}
        </p>
      )}
      <meter min="0" max={String(LIMITS.storage)} value={String(data.used)} aria-label="保管の使用量" />
    </section>
    {scope !== null && shared !== null && (
      <SharedSection shell={shell} workspace={scope.workspace} session={scope.session} shared={shared} />
    )}
    <section>
      {data.files.length === 0 ? (
        <p>
          {scope === null ? '保管しているファイルはありません。' : 'この範囲の発言に添えられたファイルはありません。'}
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>名前</th>
              <th>大きさ</th>
              <th>送り主</th>
              <th>期限</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.files.map((file) => {
              const from = formatAddress(file.uploader);
              return (
                <tr>
                  <td data-label="名前">
                    <a href={url(file.id)} download={file.name}>
                      {file.name}
                    </a>
                  </td>
                  <td class="nowrap" data-label="大きさ">
                    {formatSize(file.size)}
                  </td>
                  <td data-label="送り主">{from === OWNER ? (shell.viewer.team ? '画面から' : 'あなた') : from}</td>
                  <td class="nowrap" data-label="期限">
                    {jst(expiresAt(file)).slice(0, 10)}
                  </td>
                  <td data-label="操作">
                    {shell.viewer.admin && (
                      <button type="button" class="quiet sm remove" popovertarget={`delete-${file.id}`}>
                        <Icon name="trash" />
                        削除…
                      </button>
                    )}
                    <Modal id={`delete-${file.id}`} title="このファイルを削除しますか">
                      <p>{file.name} を削除します。元に戻せません。</p>
                      <form class="modal-actions" method="post" action={`${url(file.id)}/delete${scopeQuery(scope)}`}>
                        <button
                          type="button"
                          class="quiet"
                          popovertarget={`delete-${file.id}`}
                          popovertargetaction="hide"
                        >
                          やめる
                        </button>
                        <button class="danger" type="submit">
                          削除する
                        </button>
                      </form>
                    </Modal>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  </Page>
);
