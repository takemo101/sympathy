// 会話の右のパネル：参加者・設定・ファイル。読み直しで入れ替える一覧もここに置く
import { OWNER } from '../../../shared/protocol.ts';
import { previewKind } from '../files.ts';
import { formatSize } from '../format.ts';
import type { ChatLiveView, SharedFile } from '../hub-types.ts';
import { formatAddress } from '../store-types.ts';
import type { Current } from './chat-common.tsx';
import { MemberActions, Members, ModelChoices } from './chat-members.tsx';
import { FileLink } from './file-link.tsx';
import { Icon } from './icons.tsx';
import { PeekClose } from './layout.tsx';
import { chatPath, filePath, scopeQuery } from './paths.ts';
import { Switch } from './view-common.tsx';

/** ワークスペースの共有ファイル（F31）。「添える」は、入力欄に `#名前` を足す */
export const SharedList = ({ files, insertable }: { files: readonly SharedFile[]; insertable: boolean }) => (
  <ul class="shared-list" data-part="shared-list">
    {files.length === 0 ? (
      <li class="muted">まだありません。</li>
    ) : (
      files.map((file) => (
        <li>
          <FileLink id={file.fileId} name={file.name} size={file.size} class="file-name">
            <i aria-hidden="true">#</i>
            {file.name}
          </FileLink>
          <small class="muted">
            版 {file.version}・{formatSize(file.size)}
          </small>
          {insertable && (
            <button type="button" class="quiet sm" data-insert={file.name} aria-label={`${file.name} を指示に添える`}>
              添える
            </button>
          )}
        </li>
      ))
    )}
  </ul>
);

/** このセッションに添えられたファイル */
export const SessionFiles = ({ files }: { files: ChatLiveView['thread']['files'] }) => (
  <ul class="session-files" data-part="files">
    {files.length === 0 ? (
      <li class="muted">まだありません。</li>
    ) : (
      files.map((file) => {
        const href = filePath(file.id);
        const from = formatAddress(file.uploader);
        return (
          <li>
            {previewKind(file.type) === 'image' && <img src={href} alt="" loading="lazy" />}
            <FileLink id={file.id} name={file.name} size={file.size}>
              {file.name}
            </FileLink>
            <small class="muted">
              {formatSize(file.size)}・{from === OWNER ? 'あなた' : from}
            </small>
          </li>
        );
      })
    )}
  </ul>
);

/**
 * このセッションの参加者・設定・ファイルをまとめる。設定はここに足す。
 * 狭い画面ではサイドピーク（`manual` なので、外の会話を操作しても閉じない）
 */
export const Detail = ({
  current,
  thread,
  admin,
}: {
  current: Current;
  thread: NonNullable<Current['thread']>;
  admin: boolean;
}) => {
  const path = chatPath(current.workspace.id, thread.session.id);
  const { talk } = thread.session;
  return (
    <aside class="detail" id="detail" popover="manual" aria-label="参加者・設定・ファイル">
      <PeekClose target="detail" />
      <section>
        <h2>
          参加者<span class="count">{current.members.length}</span>
        </h2>
        <Members members={current.members} />
        <MemberActions current={current} />
        {current.workspace.instructions !== '' && <p class="muted instructions">{current.workspace.instructions}</p>}
      </section>
      {current.members.length > 0 && (
        <section>
          <h2>モデルと思考の深さ</h2>
          {/* 選ぶとすぐ保存する（スクリプトがなければ、ボタンで） */}
          <form method="post" action={`${path}/models`} data-autosubmit>
            {current.members.map((member) => {
              const override = thread.models[member.address];
              const inherited = (value: string) => (value === '' ? 'エージェントの既定' : `ワークスペース（${value}）`);
              return (
                <fieldset class="pick-model" disabled={!member.mine}>
                  <legend>{member.address}</legend>
                  <input type="hidden" name="member" value={member.address} />
                  <ModelChoices
                    address={member.address}
                    options={current.options[member.address]}
                    model={override?.model ?? ''}
                    effort={override?.effort ?? ''}
                    fallback={{ model: inherited(member.rules.model), effort: inherited(member.rules.effort) }}
                  />
                </fieldset>
              );
            })}
            <button type="submit" class="quiet sm">
              このセッションに適用
            </button>
          </form>
          <p class="muted">このセッションの次の依頼から使います。</p>
        </section>
      )}
      <section>
        <h2 id="talk-title">端末どうしの会話</h2>
        <form method="post" action={`${path}/talk`}>
          <input type="hidden" name="talk" value={talk ? 'off' : 'on'} />
          <Switch on={talk} text={talk ? 'オン' : 'オフ'} aria-labelledby="talk-title" />
        </form>
        <p class="muted">
          {talk
            ? 'エージェントどうしで相談できます。利用枠を使います（1 回の指示につき依頼 20 件まで）。'
            : 'エージェントはあなたにだけ返信します。'}
        </p>
      </section>
      <section>
        <h2>アーティファクト</h2>
        {current.artifacts.length === 0 ? (
          <p class="muted">会話の HTML は「保存」で追加できます。</p>
        ) : (
          <ul class="plain">
            {current.artifacts.slice(0, 5).map((a) => (
              <li>
                {/* 会話を離れずに開く（client/viewer-modal.ts） */}
                <a href={`/admin/artifacts/${a.id}`} data-app={a.name}>
                  {a.name}
                </a>
                <span class="muted">版 {a.version}</span>
              </li>
            ))}
          </ul>
        )}
        <a
          class="button ghost sm"
          href={`/admin/artifacts${scopeQuery({ workspace: current.workspace.id, session: null })}`}
        >
          すべて見る
          <Icon name="chevron" />
        </a>
      </section>
      <section>
        <h2>ファイル</h2>
        <h3>共有ファイル</h3>
        <SharedList files={thread.shared} insertable={current.members.length > 0} />
        <h3>このセッションの添付</h3>
        <SessionFiles files={thread.files} />
        <a
          class="button ghost sm"
          href={`/admin/files${scopeQuery({ workspace: current.workspace.id, session: thread.session.id })}`}
        >
          すべて見る
          <Icon name="chevron" />
        </a>
      </section>
      <section>
        <h2>このセッション</h2>
        <div class="button-row">
          <button type="button" class="quiet sm" popovertarget="rename">
            <Icon name="pencil" />
            名前を変更
          </button>
          {admin && (
            <button type="button" class="quiet sm remove" popovertarget="delete">
              <Icon name="trash" />
              削除…
            </button>
          )}
        </div>
      </section>
    </aside>
  );
};
