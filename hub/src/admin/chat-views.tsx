import {
  type Activity,
  type AgentOptions,
  type Choice,
  type FileRef,
  LIMITS,
  OWNER,
} from '../../../shared/protocol.ts';
import { UNTITLED } from '../chat.ts';
import { previewKind } from '../files.ts';
import type { ChatLiveView, ChatMember, ChatView, Pending, ShownMessage } from '../hub.ts';
import { formatSize } from '../size.ts';
import { formatAddress } from '../store.ts';
import { Attachments } from './file-views.tsx';
import { Icon } from './icons.tsx';
import {
  AppShell,
  LINK,
  Machines,
  Menu,
  Modal,
  NewSession,
  PeekClose,
  type Shell,
  scopeQuery,
  Tabs,
} from './layout.tsx';
import { jst, State } from './views.tsx';

/** 画面を出し直すときの、失敗の理由と打ちかけの内容 */
export interface ChatForm {
  readonly workspaceError?: string;
  readonly sessionError?: string;
  readonly renameError?: string;
  readonly memberError?: string;
  readonly rulesError?: string;
  readonly sendError?: string;
  readonly to?: readonly string[] | undefined;
  readonly body?: string;
  /** 受信箱に置く（F26） */
  readonly later?: boolean;
  /** 上げ終えた添付 */
  readonly files?: readonly FileRef[];
}

type Current = NonNullable<ChatView['current']>;

/** これより長い端末どうしの発言は、畳んで出す */
const FOLD_LENGTH = 600;

/** 畳んだ発言の手がかり：記号だけの行を飛ばした最初の行 */
const excerpt = (body: string): string =>
  (body.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line) && !line.startsWith('```')) ?? '')
    .replace(/^[\s#>*-]+/, '')
    .slice(0, 80);

const Alert = ({ text }: { text: string | undefined }) =>
  text === undefined ? null : (
    <p class="alert" role="alert">
      {text}
    </p>
  );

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

const Members = ({ members }: { members: readonly ChatMember[] }) => (
  <ul class="members" data-part="members">
    {members.length === 0 ? (
      <li class="muted">参加者がいません。</li>
    ) : (
      members.map((member) => <Member member={member} />)
    )}
  </ul>
);

/** 送り主の印の色。同じ宛先はいつも同じ色にする */
const hue = (address: string): number => [...address].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;

/**
 * 1 つの本文を複数の相手に送ったものを、1 つの発言にまとめる：
 * 画面からの同じ指示（起点が同じ持ち主の依頼）と、回答とそのメンションで届けた依頼
 */
function grouped(messages: readonly ShownMessage[]): [ShownMessage, ...ShownMessage[]][] {
  const groups: [ShownMessage, ...ShownMessage[]][] = [];
  for (const message of messages) {
    const last = groups.at(-1);
    const same =
      last !== undefined &&
      formatAddress(message.from) === formatAddress(last[0].from) &&
      (formatAddress(message.from) === OWNER
        ? last[0].root === message.root
        : message.cause !== null && last[0].replyTo === message.cause && last[0].body === message.body);
    if (same) last.push(message);
    else groups.push([message]);
  }
  return groups;
}

const Entry = ({ messages }: { messages: readonly [ShownMessage, ...ShownMessage[]] }) => {
  const [message] = messages;
  const from = formatAddress(message.from);
  const to = formatAddress(message.to);
  // 画面の指示・画面への回答・端末どうしのやりとりを、見た目で分ける
  const tone = from === OWNER ? 'mine' : to === OWNER ? 'answer' : 'between';
  const name = from === OWNER ? message.fromLabel : from.slice(from.indexOf('/') + 1);
  const at = jst(message.createdAt);
  const meta = (
    <>
      <b>{message.fromLabel}</b>
      {messages.length === 1 && <span>→ {message.toLabel}</span>}
      <time title={`${at} JST`}>{at.slice(5, 16)}</time>
      {!message.ok && <span class="badge bad">失敗</span>}
      {/* 持ち主への回答は配らないので、状態はない */}
      {tone !== 'answer' && messages.length === 1 && <State state={message.state} later={message.later} />}
      {messages.length > 1 &&
        messages.map((m) => {
          const recipient = formatAddress(m.to);
          return (
            <span class="rcpt">
              → {m.toLabel} {recipient !== OWNER && <State state={m.state} later={m.later} />}
            </span>
          );
        })}
    </>
  );
  // 本文は文字のまま送り、ブラウザが無害化して描く
  const body = (
    <>
      {(message.body !== '' || message.files.length === 0) && (
        <div class="body" data-markdown={message.body === '' ? undefined : true}>
          {message.body === '' ? '（本文なし）' : message.body}
        </div>
      )}
      <Attachments files={message.files} preview />
    </>
  );
  return (
    <li class={`msg ${tone}${message.ok ? '' : ' failed'}`} data-id={message.id}>
      <span class={message.mine ? 'avatar owner' : `avatar hue${hue(message.fromLabel)}`} aria-hidden="true">
        {message.mine ? '私' : name.charAt(0).toUpperCase()}
      </span>
      {tone === 'between' ? (
        <details class="content" open={!message.ok || message.body.length <= FOLD_LENGTH}>
          <summary class="meta">
            {meta}
            <span class="excerpt">{excerpt(message.body) || message.files.map((f) => f.name).join('、')}</span>
          </summary>
          {body}
        </details>
      ) : (
        <div class="content">
          <div class="meta">{meta}</div>
          {body}
        </div>
      )}
    </li>
  );
};

const Timeline = ({ thread }: { thread: ChatLiveView['thread'] }) => (
  <ol class="timeline" data-part="timeline">
    {thread.older && <li class="hint">直近の 100 件を表示しています。</li>}
    {thread.messages.length === 0 && <li class="hint">宛先を選んで、指示を送ってください。</li>}
    {grouped(thread.messages).map((messages) => (
      <Entry messages={messages} />
    ))}
  </ol>
);

const ACTIVITY: Record<Activity, string> = {
  think: '考えています',
  read: 'ファイルを読んでいます',
  search: '検索しています',
  edit: 'ファイルを編集しています',
  execute: 'コマンドを実行しています',
  fetch: '情報を取得しています',
  tool: 'ツールを使っています',
  answer: '回答を書いています',
};

const PHASE: Record<Pending['phase'], string> = {
  running: '処理中',
  waiting: '順番を待っています',
  offline: '端末の接続を待っています',
  interrupted: '処理中に切断しました。再接続を待っています',
  silent: '端末の応答がありません',
  held: '受信箱にあります。端末で取り出すまで待ちます',
  taken: '端末で対応中です',
};

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** 端末がいま何をしているか。会話の末尾に出す */
const PendingList = ({ session, items }: { session: string; items: readonly Pending[] }) => (
  <ul class="pending" data-part="pending">
    {items.map((item) => (
      <li class={item.phase} data-address={item.address}>
        <span class={`avatar hue${hue(item.address)}`} aria-hidden="true">
          {item.address
            .slice(item.address.indexOf('/') + 1)
            .charAt(0)
            .toUpperCase()}
        </span>
        <span class="doing">
          <b>{item.address}</b>
          <span class={item.phase === 'interrupted' || item.phase === 'silent' ? 'bad' : undefined}>
            {item.activity === null ? PHASE[item.phase] : ACTIVITY[item.activity]}
          </span>
          {item.phase === 'running' && (
            <span class="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          {item.seconds !== null && <time data-seconds={item.seconds}>{clock(item.seconds)}</time>}
        </span>
        <form method="post" action={`${session}/stop`}>
          <input type="hidden" name="id" value={item.id} />
          <button type="submit" class="quiet sm">
            <Icon name="stop" />
            {item.phase === 'held' || item.phase === 'taken' ? '取り消す' : '止める'}
          </button>
        </form>
      </li>
    ))}
  </ul>
);

/** 5 秒ごとの読み直しの応答 */
export const ChatLive = ({ live, session }: { live: ChatLiveView; session: string }) => (
  <>
    <Members members={live.members} />
    <SessionFiles files={live.thread.files} />
    <Timeline thread={live.thread} />
    <PendingList session={session} items={live.thread.pending} />
    <Machines machines={live.machines} />
  </>
);

/** このセッションに添えられたファイル */
const SessionFiles = ({ files }: { files: ChatLiveView['thread']['files'] }) => (
  <ul class="session-files" data-part="files">
    {files.length === 0 ? (
      <li class="muted">まだありません。</li>
    ) : (
      files.map((file) => {
        const href = `/admin/files/${encodeURIComponent(file.id)}`;
        const from = formatAddress(file.uploader);
        return (
          <li>
            {previewKind(file.type) === 'image' && <img src={href} alt="" loading="lazy" />}
            <a href={href} download={file.name}>
              {file.name}
            </a>
            <small class="muted">
              {formatSize(file.size)}・{from === OWNER ? 'あなた' : from}
            </small>
          </li>
        );
      })
    )}
  </ul>
);

/** 参加者の節の操作。パネルとワークスペースの画面で同じ */
const MemberActions = ({ current }: { current: Current }) => (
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

/**
 * 右のパネル。このセッションの参加者・設定・ファイルをまとめる。設定はここに足す。
 * 狭い画面ではサイドピーク（`manual` なので、外の会話を操作しても閉じない）
 */
const Detail = ({
  current,
  thread,
  admin,
}: {
  current: Current;
  thread: NonNullable<Current['thread']>;
  admin: boolean;
}) => {
  const path = `/admin/chat/${current.workspace.id}/${thread.session.id}`;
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
          <button
            type="submit"
            class="switch"
            role="switch"
            aria-checked={talk ? 'true' : 'false'}
            aria-labelledby="talk-title"
          >
            <span aria-hidden="true" />
            {talk ? 'オン' : 'オフ'}
          </button>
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
                <a href={`/admin/artifacts/${a.id}`}>{a.name}</a>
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

const DeleteModal = ({
  kind,
  name,
  action,
  impact,
}: {
  kind: 'ワークスペース' | 'セッション';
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
      <li>端末とプロジェクトの登録は残ります。</li>
    </ul>
    <form method="post" action={action}>
      <div class="modal-actions">
        <button type="button" class="quiet" popovertarget="delete" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit" class="danger">
          削除する
        </button>
      </div>
    </form>
  </Modal>
);

const MemberModal = ({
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

const ModelChoices = ({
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
const RulesModal = ({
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
  kind: 'ワークスペース' | 'セッション';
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
      <input id="rename-name" name="name" value={value} maxlength={80} required autofocus />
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

const RenameButton = () => (
  <button type="button" class="ghost square rename" popovertarget="rename" aria-label="名前を変更" title="名前を変更">
    <Icon name="pencil" />
  </button>
);

const Compose = ({ current, form }: { current: Current; form: ChatForm }) => {
  if (current.members.length === 0) {
    return (
      <div class="compose">
        <p>指示を送るには、参加する宛先を選んでください。</p>
        <button type="button" popovertarget="members">
          参加者を追加
        </button>
      </div>
    );
  }
  // 直前に送った宛先を引き継ぐ。最初は、参加者が 1 つのときだけ選んでおく
  const selected = new Set(form.to ?? (current.members.length === 1 ? [current.members[0]?.address] : []));
  return (
    <form id="compose" class="compose" method="post">
      {/* 選んだファイルは、ブラウザのスクリプトが 1 つずつ上げて、ID のチェックボックスにする */}
      <Alert text={form.sendError} />
      <div id="mention-list" class="mentions" role="listbox" aria-label="宛先の候補" hidden />
      <div class="box">
        <fieldset class="to">
          <legend>宛先</legend>
          {current.members.map((m) => (
            <label title={m.description}>
              <input type="checkbox" name="to" value={m.address} checked={selected.has(m.address)} />
              <span>
                <i class={`dot state-${m.busy ? 'busy' : m.link}`} />
                {m.address}
              </span>
            </label>
          ))}
        </fieldset>
        <textarea
          name="body"
          rows={2}
          required
          aria-label="指示"
          aria-autocomplete="list"
          aria-controls="mention-list"
          placeholder="指示を入力。@ で宛先を指定できます"
        >
          {/* HTML は textarea の先頭の改行を 1 つ捨てる */}
          {`\n${form.body ?? ''}`}
        </textarea>
        <ul class="picked">
          {form.files?.map((file) => (
            <li>
              <label>
                <input type="checkbox" name="file" value={file.id} checked />
                <span>{file.name}</span> <small class="muted">{formatSize(file.size)}</small>
              </label>
            </li>
          ))}
        </ul>
        <div class="tools">
          <label class="pick" hidden>
            <Icon name="clip" />
            添付
            <input type="file" multiple />
          </label>
          <button type="button" class="ghost sm at" hidden>
            <Icon name="at" />
            宛先
          </button>
          <label class="check later" title="エージェントを起こさず、端末の受信箱に置きます">
            <input type="checkbox" name="later" value="on" checked={form.later} />
            <span>あとで</span>
          </label>
          <small class="keys">⌘ / Ctrl + Enter で送信・Markdown 可</small>
          <button type="submit" class="sm">
            <span>送る</span>
            <Icon name="send" />
          </button>
        </div>
      </div>
      <p class="recipients-note" role="status" hidden />
      <p class="note" role="status" hidden />
    </form>
  );
};

const Steps = ({ view, shell }: { view: ChatView; shell: Shell }) => {
  if (shell.nav.machines.length === 0) {
    return (
      <section>
        <h2>端末を追加しましょう</h2>
        <p>エージェントを動かす Mac を追加します。</p>
        <p>
          <a class="button sm" href="/admin/machines">
            端末を追加
          </a>
        </p>
      </section>
    );
  }
  return (
    <section class="narrow">
      <div class="section-head">
        <h2>
          {view.workspaces.length === 0 && shell.viewer.admin ? 'ワークスペースを作りましょう' : 'ワークスペース'}
        </h2>
        {shell.viewer.admin && (
          <button type="button" class="sm" popovertarget="new-workspace">
            <Icon name="plus" />
            新しいワークスペース
          </button>
        )}
      </div>
      <p class="muted">
        {shell.viewer.admin
          ? 'プロジェクトごとに作り、セッションで指示を送ります。'
          : view.workspaces.length === 0
            ? '参加しているワークスペースはありません。'
            : '自分の端末は「参加者」から追加できます。'}
      </p>
      {view.workspaces.length > 0 && (
        <ul class="cards">
          {view.workspaces.map((w) => (
            <li>
              <a href={`/admin/chat/${w.id}`}>
                <span class="title">{w.name}</span>
                <Icon name="chevron" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export const ChatPage = ({ shell, view, form }: { shell: Shell; view: ChatView; form: ChatForm }) => {
  const { current } = view;
  const thread = current?.thread ?? null;
  const here = {
    section: 'chat' as const,
    workspace: current?.workspace.id,
    session: thread?.session.id,
  };
  // 失敗して出し直したモーダルを閉じるときに戻る、いまの画面
  const back =
    current === null
      ? '/admin/chat'
      : `/admin/chat/${current.workspace.id}${thread === null ? '' : `/${thread.session.id}`}`;
  const modals =
    current === null ? null : (
      <>
        <MemberModal current={current} error={form.memberError} back={back} admin={shell.viewer.admin} />
        {current.members.length > 0 && (
          <RulesModal current={current} error={form.rulesError} back={back} admin={shell.viewer.admin} />
        )}
        <RenameModal
          kind={thread === null ? 'ワークスペース' : 'セッション'}
          action={`${back}/title`}
          id={thread === null ? current.workspace.id : thread.session.id}
          value={
            thread === null ? current.workspace.name : thread.session.title === UNTITLED ? '' : thread.session.title
          }
          error={form.renameError}
          back={back}
          admin={shell.viewer.admin}
        />
        <DeleteModal
          kind={thread === null ? 'ワークスペース' : 'セッション'}
          name={thread === null ? current.workspace.name : thread.session.title}
          action={`${back}/delete`}
          impact={current.impact}
        />
      </>
    );
  if (current === null || thread === null) {
    return (
      <AppShell
        shell={shell}
        here={here}
        title={current?.workspace.name ?? 'チャット'}
        workspaceError={form.workspaceError}
      >
        <header class="bar">
          <Menu />
          <h1>{current?.workspace.name ?? 'チャット'}</h1>
          {current !== null && shell.viewer.admin && <RenameButton />}
          {current !== null && <Tabs scope={{ workspace: current.workspace.id, session: null }} view="chat" />}
        </header>
        <div class="scroll">
          <div class="page">
            {current === null ? (
              <Steps view={view} shell={shell} />
            ) : (
              <div class="narrow">
                <section>
                  <div class="section-head">
                    <h2>
                      参加者<span class="count">{current.members.length}</span>
                    </h2>
                    <MemberActions current={current} />
                  </div>
                  <Members members={current.members} />
                </section>
                <section>
                  <div class="section-head">
                    <h2>
                      セッション<span class="count">{current.sessions.length}</span>
                    </h2>
                    <NewSession workspace={current.workspace.id} label="新しいセッション" />
                  </div>
                  {current.sessions.length === 0 && <p class="muted">セッションを作ると、指示を送れます。</p>}
                  <Alert text={form.sessionError} />
                  {current.sessions.length > 0 && (
                    <ul class="cards">
                      {current.sessions.map((session) => (
                        <li>
                          <a href={`/admin/chat/${current.workspace.id}/${session.id}`}>
                            <span class="title">{session.title}</span>
                            {session.talk && <span class="badge warn">会話オン</span>}
                            <Icon name="chevron" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
        {modals}
      </AppShell>
    );
  }
  return (
    <AppShell
      shell={shell}
      here={here}
      title={thread.session.title}
      script="chat"
      aside={<Detail current={current} thread={thread} admin={shell.viewer.admin} />}
    >
      <header class="bar">
        <Menu />
        <h1>{thread.session.title}</h1>
        <RenameButton />
        <a class="muted" href={`/admin/chat/${current.workspace.id}`}>
          {current.workspace.name}
        </a>
        <Tabs scope={{ workspace: current.workspace.id, session: thread.session.id }} view="chat" />
        <button id="fold" class="ghost sm" type="button" hidden>
          <Icon name="fold" />
          やりとりを畳む・開く
        </button>
        <button
          type="button"
          class="ghost square detail-toggle"
          popovertarget="detail"
          aria-label={thread.session.talk ? '参加者・設定（会話オン）' : '参加者・設定'}
          title="参加者・設定"
        >
          <Icon name="panelRight" />
          {thread.session.talk && <span class="dot warn" />}
        </button>
      </header>
      <div id="live" class="scroll">
        <Timeline thread={thread} />
        <PendingList session={back} items={thread.pending} />
      </div>
      <Compose current={current} form={form} />
      {modals}
    </AppShell>
  );
};
