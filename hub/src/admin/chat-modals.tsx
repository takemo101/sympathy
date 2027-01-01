// ワークスペースとセッションの画面で開くモーダル。名前の変更と削除の対象は、開いている方
import { NAME_MAX, UNTITLED } from '../chat.ts';
import type { ChatForm, Current } from './chat-common.tsx';
import { MemberModal, RulesModal } from './chat-members.tsx';
import { Icon } from './icons.tsx';
import { Cancel, Modal } from './modal.tsx';
import { chatPath } from './paths.ts';

type Kind = 'ワークスペース' | 'セッション';

const DeleteModal = ({
  kind,
  name,
  action,
  impact,
}: {
  kind: Kind;
  name: string;
  action: string;
  impact: Current['impact'];
}) => (
  <Modal id="delete" title={`この${kind}を削除しますか`}>
    <p>
      「{name}」の{kind === 'ワークスペース' && 'すべてのセッションと'}発言 {impact.messages}{' '}
      件を消します。元に戻せません。
    </p>
    <ul class="effects">
      {impact.open > 0 && (
        <li>
          <b>処理中・順番待ちの {impact.open} 件は中止します。</b>すでに行われた変更は戻りません。
        </li>
      )}
      {impact.files > 0 && <li>添付ファイルも削除されます（端末に保存した分は残ります）。</li>}
      {kind === 'ワークスペース' && <li>共有ファイルも削除されます。</li>}
      <li>端末とプロジェクトの登録は残ります。</li>
    </ul>
    <form method="post" action={action}>
      <div class="modal-actions">
        <Cancel target="delete" />
        <button type="submit" class="danger">
          削除する
        </button>
      </div>
    </form>
  </Modal>
);

/** 名前の変更。ID は、調べものや問い合わせで指せるように出す */
const RenameModal = ({
  kind,
  action,
  id,
  value,
  error,
  back,
  admin,
}: {
  kind: Kind;
  action: string;
  admin: boolean;
  id: string;
  value: string;
  error: string | undefined;
  back: string;
}) => (
  <Modal id="rename" title={`${kind}の名前を変更`} error={error} back={back}>
    <form method="post" action={action}>
      <label for="rename-name">名前</label>
      <input id="rename-name" name="name" value={value} maxlength={NAME_MAX} required autofocus />
      <p class="muted ident">
        {kind} ID：<code>{id}</code>
      </p>
      <div class="modal-actions">
        {admin && (
          <button type="button" class="quiet remove" popovertarget="delete">
            <Icon name="trash" />
            削除…
          </button>
        )}
        <button type="submit">保存</button>
      </div>
    </form>
  </Modal>
);

export const ChatModals = ({ current, form, admin }: { current: Current; form: ChatForm; admin: boolean }) => {
  const { workspace, thread } = current;
  // 名前の変更と削除の対象。題がまだないセッションは、名前の欄を空にする
  const target =
    thread === null
      ? { kind: 'ワークスペース' as const, id: workspace.id, name: workspace.name, value: workspace.name }
      : {
          kind: 'セッション' as const,
          id: thread.session.id,
          name: thread.session.title,
          value: thread.session.title === UNTITLED ? '' : thread.session.title,
        };
  // 失敗して出し直したモーダルを閉じるときに戻る、いまの画面
  const back = chatPath(workspace.id, thread?.session.id);
  return (
    <>
      <MemberModal current={current} error={form.memberError} back={back} admin={admin} />
      {current.members.length > 0 && <RulesModal current={current} error={form.rulesError} back={back} admin={admin} />}
      <RenameModal
        kind={target.kind}
        action={`${back}/title`}
        id={target.id}
        value={target.value}
        error={form.renameError}
        back={back}
        admin={admin}
      />
      <DeleteModal kind={target.kind} name={target.name} action={`${back}/delete`} impact={current.impact} />
    </>
  );
};
