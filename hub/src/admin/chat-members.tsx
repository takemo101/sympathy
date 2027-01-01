import { type AgentOptions, type Choice, LIMITS } from '../../../shared/protocol.ts';
import type { ChatMember } from '../hub-types.ts';
import type { Current } from './chat-common.tsx';
import { Icon } from './icons.tsx';
import { LINK, Modal } from './layout.tsx';

const UNREGISTERED = { label: '未登録', tone: 'off' };

const Member = ({ member }: { member: ChatMember }) => {
  const link = member.link === 'unregistered' ? UNREGISTERED : LINK[member.link];
  return (
    <li
      data-address={member.address}
      data-state={member.busy && member.link !== 'stale' ? 'busy' : member.link}
      data-role={member.rules.role.split('\n')[0] || member.description}
    >
      <span class={`dot ${member.busy ? 'warn' : link.tone}`} />
      <span class="address">{member.address}</span>
      <small class={member.busy ? 'warn' : link.tone}>{member.busy ? `${link.label}・処理中` : link.label}</small>
      {member.rules.readOnly && <span class="badge">読み取りのみ</span>}
      {!member.rules.attach && <span class="badge">添付不可</span>}
      {member.rules.role !== '' && <small class="role">{member.rules.role}</small>}
      {member.error !== null && <small class="bad error">直近の失敗：{member.error}</small>}
    </li>
  );
};

export const Members = ({ members }: { members: readonly ChatMember[] }) => (
  <ul class="members" data-part="members">
    {members.length === 0 ? (
      <li class="muted">参加者がいません。</li>
    ) : (
      members.map((member) => <Member member={member} />)
    )}
  </ul>
);

/** 参加者の節の操作。パネルとワークスペースの画面で同じ */
export const MemberActions = ({ current }: { current: Current }) => (
  <div class="button-row">
    <button type="button" class="quiet sm" popovertarget="members">
      <Icon name="users" />
      参加者
    </button>
    {current.members.length > 0 && (
      <button type="button" class="quiet sm" popovertarget="rules">
        <Icon name="sliders" />
        エージェント設定
      </button>
    )}
  </div>
);

export const MemberModal = ({
  current,
  error,
  back,
  admin,
}: {
  current: Current;
  error: string | undefined;
  back: string;
  admin: boolean;
}) => {
  const chosen = new Set(current.members.map((m) => m.address));
  const joined = new Map(current.members.map((m) => [m.address, m]));
  // 登録から消えた参加者も出す（保存で黙って外さない）
  const registered = new Map(current.registered.map((project) => [project.address, project]));
  const choices = [...new Set([...registered.keys(), ...chosen])].sort();
  return (
    <Modal id="members" title="参加者" error={error} back={back}>
      {choices.length === 0 ? (
        <p>
          宛先がありません。<a href="/admin/machines">端末を追加</a>して、sympathy add と sympathy daemon
          を実行してください。
        </p>
      ) : (
        <form method="post" action={`/admin/chat/${current.workspace.id}/members`}>
          {current.thread !== null && <input type="hidden" name="session" value={current.thread.session.id} />}

          <div class="choices">
            {choices.map((address) => {
              const project = registered.get(address);
              // 登録の一覧にあるのは、自分の端末だけ。ほかは、参加中の他人の端末か、未登録
              const member = joined.get(address);
              const theirs = project === undefined && member !== undefined && !member.mine;
              const note =
                project !== undefined
                  ? `${project.agent}・${project.access === 'write' ? '読み書き' : '読み取り'}${project.description === '' ? '' : `・${project.description}`}`
                  : theirs
                    ? `${member.ownerName}の端末${member.link === 'unregistered' ? '・未登録' : ''}`
                    : '（未登録）';
              return (
                <label class="check">
                  <input
                    type="checkbox"
                    name="member"
                    value={address}
                    checked={chosen.has(address)}
                    disabled={theirs && !admin}
                  />
                  <span>
                    {address}
                    <small class="muted">{note}</small>
                  </span>
                </label>
              );
            })}
          </div>
          <p class="muted">
            各端末で <code>sympathy add</code> したフォルダが並びます。
          </p>
          <div class="modal-actions">
            <button type="button" class="quiet" popovertarget="members" popovertargetaction="hide">
              やめる
            </button>
            <button type="submit">保存</button>
          </div>
        </form>
      )}
    </Modal>
  );
};

/** モデルか思考の深さを選ぶ欄。選択肢は、端末のエージェントが出したもの */
const Choose = ({
  name,
  label,
  value,
  choices,
  fallback,
}: {
  name: string;
  label: string;
  value: string;
  choices: readonly Choice[];
  /** 指定しないときの表示 */
  fallback: string;
}) => (
  <label class="choose">
    <span>{label}</span>
    <select name={name}>
      <option value="" selected={value === ''}>
        {fallback}
      </option>
      {choices.map((choice) => (
        <option value={choice.value} selected={choice.value === value}>
          {choice.name}
        </option>
      ))}
      {value !== '' && !choices.some((choice) => choice.value === value) && (
        <option value={value} selected>
          {value}（いまは選べません）
        </option>
      )}
    </select>
  </label>
);

export const ModelChoices = ({
  address,
  options,
  model,
  effort,
  fallback,
}: {
  address: string;
  options: AgentOptions | undefined;
  model: string;
  effort: string;
  fallback: { model: string; effort: string };
}) =>
  options === undefined && model === '' && effort === '' ? (
    <p class="muted">端末が接続すると、モデルを選べます。</p>
  ) : (
    <div class="chooses">
      <Choose
        name={`model:${address}`}
        label="モデル"
        value={model}
        choices={options?.models ?? []}
        fallback={fallback.model}
      />
      <Choose
        name={`effort:${address}`}
        label="思考の深さ"
        value={effort}
        choices={options?.efforts ?? []}
        fallback={fallback.effort}
      />
    </div>
  );

/** このワークスペースでの端末の振る舞い */
export const RulesModal = ({
  current,
  error,
  back,
  admin,
}: {
  current: Current;
  error: string | undefined;
  back: string;
  admin: boolean;
}) => (
  <Modal id="rules" title="エージェント設定" error={error} back={back}>
    <form method="post" action={`/admin/chat/${current.workspace.id}/rules`}>
      {current.thread !== null && <input type="hidden" name="session" value={current.thread.session.id} />}
      <label for="rules-common">全員への指示</label>
      <textarea
        id="rules-common"
        name="common"
        rows={3}
        maxlength={LIMITS.instructions}
        placeholder="例: 回答は日本語で短く"
        readonly={!admin}
      >
        {`\n${current.workspace.instructions}`}
      </textarea>
      {current.members.map((member) => (
        <fieldset class="rule" disabled={!member.mine}>
          <legend>
            {member.address}
            {!member.mine && <small class="muted">（{member.ownerName}の端末）</small>}
          </legend>
          <input type="hidden" name="member" value={member.address} />
          <label for={`role:${member.address}`}>このワークスペースでの役割</label>
          <textarea
            id={`role:${member.address}`}
            name={`role:${member.address}`}
            rows={2}
            maxlength={LIMITS.instructions}
            placeholder="例: レビューだけをする"
          >
            {`\n${member.rules.role}`}
          </textarea>
          <ModelChoices
            address={member.address}
            options={current.options[member.address]}
            model={member.rules.model}
            effort={member.rules.effort}
            fallback={{ model: 'エージェントの既定', effort: 'エージェントの既定' }}
          />
          <label class="check">
            <input type="checkbox" name="readOnly" value={member.address} checked={member.rules.readOnly} />
            <span>
              読み取りのみ
              {member.access === 'read' && <small class="muted">（端末で読み取り専用に登録）</small>}
            </span>
          </label>
          <label class="check">
            <input type="checkbox" name="attach" value={member.address} checked={member.rules.attach} />
            <span>ファイルの添付を許可</span>
          </label>
        </fieldset>
      ))}
      <p class="muted">次の依頼から、全セッションに適用します。書き込みの許可は、端末の登録で変えます。</p>
      <div class="modal-actions">
        <button type="button" class="quiet" popovertarget="rules" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit">保存</button>
      </div>
    </form>
  </Modal>
);
