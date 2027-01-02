// ワークスペースとセッションの画面で開くモーダル。名前の変更と削除の対象は、開いている方
import { Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { ActionForm } from '@/components/action-form';
import { Muted } from '@/components/common';
import { Confirm, Modal } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LIMITS } from '../../../../../shared/protocol.ts';
import { NAME_MAX, UNTITLED } from '../../../chat.ts';
import { ACCESS } from '../../../format.ts';
import type { ChatView } from '../../../hub-types.ts';
import { chatPath } from '../../../paths.ts';
import { apiPath } from './api-path.ts';
import { ModelChoices } from './members.tsx';

export type Current = NonNullable<ChatView['current']>;

export type Shown = 'members' | 'rules' | 'rename' | 'delete';

const SCROLL = 'max-h-[85dvh] overflow-y-auto';

const Footer = ({ close }: { close: () => void }) => (
  <div className="flex justify-end gap-2">
    <Button type="button" variant="outline" onClick={close}>
      やめる
    </Button>
    <Button type="submit">保存</Button>
  </div>
);

const Check = ({
  name,
  value,
  checked,
  disabled,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) => (
  <label className="flex items-center gap-2 py-1 [overflow-wrap:anywhere]">
    <input
      type="checkbox"
      className="size-4 shrink-0 accent-primary"
      name={name}
      value={value}
      defaultChecked={checked}
      disabled={disabled}
    />
    <span className="min-w-0">{children}</span>
  </label>
);

function MembersModal({ current, admin, onClose }: { current: Current; admin: boolean; onClose: () => void }) {
  const chosen = new Set(current.members.map((m) => m.address));
  const joined = new Map(current.members.map((m) => [m.address, m]));
  // 登録から消えた参加者も出す（保存で黙って外さない）
  const registered = new Map(current.registered.map((project) => [project.address, project]));
  const choices = [...new Set([...registered.keys(), ...chosen])].sort();
  return (
    <Modal title="参加者" open onClose={onClose} className={SCROLL}>
      {(close) =>
        choices.length === 0 ? (
          <p>
            宛先がありません。
            <Link to="/admin/machines" className="text-primary underline">
              端末を追加
            </Link>
            して、sympathy add と sympathy daemon を実行してください。
          </p>
        ) : (
          <ActionForm
            action={`${apiPath(chatPath(current.workspace.id))}/members`}
            onDone={close}
            className="grid gap-3"
          >
            <div>
              {choices.map((address) => {
                const project = registered.get(address);
                // 登録の一覧にあるのは、自分の端末だけ。ほかは、参加中の他人の端末か、未登録
                const member = joined.get(address);
                const theirs = project === undefined && member !== undefined && !member.mine;
                const note =
                  project !== undefined
                    ? `${project.agent}・${ACCESS[project.access]}${project.description === '' ? '' : `・${project.description}`}`
                    : theirs
                      ? `${member.ownerName}の端末${member.link === 'unregistered' ? '・未登録' : ''}`
                      : '（未登録）';
                return (
                  <Check
                    key={address}
                    name="member"
                    value={address}
                    checked={chosen.has(address)}
                    disabled={theirs && !admin}
                  >
                    {address}
                    <small className="block text-muted-foreground">{note}</small>
                  </Check>
                );
              })}
            </div>
            <Muted>
              各端末で <code>sympathy add</code> したフォルダが並びます。
            </Muted>
            <Footer close={close} />
          </ActionForm>
        )
      }
    </Modal>
  );
}

/** このワークスペースでの端末の振る舞い */
function RulesModal({ current, admin, onClose }: { current: Current; admin: boolean; onClose: () => void }) {
  return (
    <Modal title="エージェント設定" open onClose={onClose} className={SCROLL}>
      {(close) => (
        <ActionForm action={`${apiPath(chatPath(current.workspace.id))}/rules`} onDone={close} className="grid gap-3">
          <Label htmlFor="rules-common">全員への指示</Label>
          <Textarea
            id="rules-common"
            name="common"
            rows={3}
            maxLength={LIMITS.instructions}
            placeholder="例: 回答は日本語で短く"
            readOnly={!admin}
            defaultValue={current.workspace.instructions}
          />
          {current.members.map((member) => (
            <fieldset
              key={member.address}
              className="grid min-w-0 gap-2 border-t pt-3 disabled:opacity-60"
              disabled={!member.mine}
            >
              <legend className="font-semibold [overflow-wrap:anywhere]">
                {member.address}
                {!member.mine && (
                  <small className="font-normal text-muted-foreground">（{member.ownerName}の端末）</small>
                )}
              </legend>
              <input type="hidden" name="member" value={member.address} />
              <Label htmlFor={`role:${member.address}`}>このワークスペースでの役割</Label>
              <Textarea
                id={`role:${member.address}`}
                name={`role:${member.address}`}
                rows={2}
                maxLength={LIMITS.instructions}
                placeholder="例: レビューだけをする"
                defaultValue={member.rules.role}
              />
              <ModelChoices
                address={member.address}
                options={current.options[member.address]}
                model={member.rules.model}
                effort={member.rules.effort}
                fallback={{ model: 'エージェントの既定', effort: 'エージェントの既定' }}
              />
              <Check name="readOnly" value={member.address} checked={member.rules.readOnly}>
                読み取りのみ
                {member.access === 'read' && (
                  <small className="text-muted-foreground">（端末で読み取り専用に登録）</small>
                )}
              </Check>
              <Check name="attach" value={member.address} checked={member.rules.attach}>
                ファイルの添付を許可
              </Check>
            </fieldset>
          ))}
          <Muted>次の依頼から、全セッションに適用します。書き込みの許可は、端末の登録で変えます。</Muted>
          <Footer close={close} />
        </ActionForm>
      )}
    </Modal>
  );
}

export function ChatModals({
  current,
  admin,
  shown,
  show,
}: {
  current: Current;
  admin: boolean;
  shown: Shown | null;
  show: (modal: Shown | null) => void;
}) {
  const { workspace, thread } = current;
  // 名前の変更と削除の対象。題がまだないセッションは、名前の欄を空にする
  const target =
    thread === null
      ? { kind: 'ワークスペース', id: workspace.id, name: workspace.name, value: workspace.name }
      : {
          kind: 'セッション',
          id: thread.session.id,
          name: thread.session.title,
          value: thread.session.title === UNTITLED ? '' : thread.session.title,
        };
  const action = apiPath(chatPath(workspace.id, thread?.session.id));
  const close = () => show(null);
  const { impact } = current;
  if (shown === 'members') return <MembersModal current={current} admin={admin} onClose={close} />;
  if (shown === 'rules') return <RulesModal current={current} admin={admin} onClose={close} />;
  if (shown === 'rename') {
    return (
      <Modal title={`${target.kind}の名前を変更`} open onClose={close}>
        {(done) => (
          // 名前の欄の ID は、調べものや問い合わせで指せるように出す
          <ActionForm action={`${action}/title`} onDone={done} className="grid gap-3">
            <Label htmlFor="rename-name">名前</Label>
            <Input id="rename-name" name="name" defaultValue={target.value} maxLength={NAME_MAX} required autoFocus />
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {target.kind} ID：<code className="select-all">{target.id}</code>
            </p>
            <div className="flex items-center justify-end gap-2">
              {admin && (
                <Button
                  type="button"
                  variant="ghost"
                  className="mr-auto text-destructive"
                  onClick={() => show('delete')}
                >
                  <Trash2 />
                  削除…
                </Button>
              )}
              <Button type="submit">保存</Button>
            </div>
          </ActionForm>
        )}
      </Modal>
    );
  }
  if (shown !== 'delete') return null;
  return (
    <Confirm
      open
      onClose={close}
      title={`この${target.kind}を削除しますか`}
      action={`${action}/delete`}
      label="削除する"
    >
      <p>
        「{target.name}」の{thread === null && 'すべてのセッションと'}発言 {impact.messages}{' '}
        件を消します。元に戻せません。
      </p>
      <ul className="mt-3 list-disc pl-5">
        {impact.open > 0 && (
          <li>
            <b>処理中・順番待ちの {impact.open} 件は中止します。</b>すでに行われた変更は戻りません。
          </li>
        )}
        {impact.files > 0 && <li>添付ファイルも削除されます（端末に保存した分は残ります）。</li>}
        {thread === null && <li>共有ファイルも削除されます。</li>}
        <li>端末とプロジェクトの登録は残ります。</li>
      </ul>
    </Confirm>
  );
}
