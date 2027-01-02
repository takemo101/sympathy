// アーティファクトのアプリの表示：枠・通信を止めた知らせ・本人の確認の画面。中身はスクリプト（client/artifact*.ts）が動かす。
// ページ（`artifact-views`）と、会話の画面のモーダルに出す文書で同じものを使う
import type { Artifact } from '../artifacts.ts';
import { UNTITLED } from '../chat.ts';
import type { ArtifactPageData } from '../hub-types.ts';
import { Document } from './layout.tsx';
import { Cancel, Modal } from './modal.tsx';
import { artifactPath } from '../paths.ts';

/** アプリが頼んだ操作を、本人が確かめる画面（F25）。開くのと押した後は、スクリプトが行う */
export const ActionDialogs = ({
  made,
  members,
  sessions,
  session,
}: Pick<ArtifactPageData, 'members' | 'sessions' | 'session'> & { made: string }) => (
  <>
    <Modal id="artifact-send" title="エージェントに送りますか">
      <p class="muted">このアプリが用意した内容です。確かめて、必要なら直してから送ってください。</p>
      {members.length === 0 ? (
        <p>ワークスペースに参加者がいません。</p>
      ) : (
        <fieldset class="picks">
          <legend>宛先</legend>
          <div class="choices">
            {members.map((address) => (
              <label class="check">
                <input type="checkbox" name="to" value={address} />
                <span>{address}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label for="send-session">セッション</label>
      <select id="send-session" data-made={made}>
        <option value="">新しく作る</option>
        {sessions.map((s) => (
          <option value={s.id} selected={s.id === session}>
            {s.title === '' ? UNTITLED : s.title}
          </option>
        ))}
      </select>
      <label for="send-body">内容</label>
      <textarea id="send-body" rows={8} data-read />
      <p class="muted" data-count />
      <p class="bad" data-failed role="alert" />
      <div class="modal-actions">
        <Cancel target="artifact-send" />
        <button type="button" data-confirm>
          送る
        </button>
      </div>
    </Modal>
    <Modal id="artifact-save" title="ファイルを保存しますか">
      <p data-name />
      <div class="modal-actions">
        <Cancel target="artifact-save" />
        <button type="button" data-confirm>
          保存
        </button>
      </div>
    </Modal>
    <Modal id="artifact-file" title="共有ファイルに保存しますか">
      <p class="muted">このアプリが用意した内容を、あなたの保存として、このワークスペースの共有ファイルに置きます。</p>
      <p>
        <b data-name /> <span data-size />
      </p>
      <p data-version />
      <p class="muted" data-note />
      <pre class="link-target" data-preview />
      <p class="bad" data-failed role="alert" />
      <div class="modal-actions">
        <Cancel target="artifact-file" />
        <button type="button" data-confirm>
          保存
        </button>
      </div>
    </Modal>
    <Modal id="artifact-open" title="このリンクを開きますか">
      <p class="muted">このアプリが指定した先です。新しいタブで開きます。</p>
      <p>
        開く先: <b data-host />
      </p>
      <pre class="link-target" data-url />
      <div class="modal-actions">
        <Cancel target="artifact-open" />
        <button type="button" data-confirm>
          開く
        </button>
      </div>
    </Modal>
  </>
);

/** 通信を止めた知らせと、アプリの枠。`admin` は、この画面から許可できるか（モーダルの中では、できない） */
export const AppFrame = ({
  artifact,
  version,
  admin,
  embedded = false,
}: {
  artifact: Artifact;
  version: number;
  admin: boolean;
  embedded?: boolean;
}) => {
  const path = artifactPath(artifact.id);
  return (
    <>
      {artifact.network !== version && (
        // 枠が通信を止められたら、スクリプトが出す
        <div class="blocked-notice" role="alert" data-blocked hidden>
          <p>
            <b>このアプリの外部通信を止めています。</b>
            <span data-hosts />
            {!admin && ' 使うには、管理者に許可を依頼してください。'}
            {admin && embedded && ' 許可は「ページで開く」から行えます。'}
          </p>
          {admin && !embedded && (
            <button type="button" class="sm" popovertarget="network">
              許可する…
            </button>
          )}
        </div>
      )}
      {/* 枠はスクリプトが作る：状態の橋渡しを、読み込みより先に用意する */}
      <div
        class="artifact"
        data-artifact
        data-version={version}
        data-frame={`${path}/frame?v=${version}`}
        data-state={`${path}/state`}
      >
        <noscript>表示には JavaScript が必要です。</noscript>
      </div>
    </>
  );
};

/** 会話の画面のモーダルに出す、アプリだけの文書。版の切り替えや管理は、ページにある */
export const ArtifactEmbed = ({
  nonce,
  admin,
  artifact,
  members,
  sessions,
  session,
}: Pick<ArtifactPageData, 'artifact' | 'members' | 'sessions' | 'session'> & { nonce: string; admin: boolean }) => (
  <Document nonce={nonce} title={artifact.name} script="artifact">
    <div class="embed fill">
      <AppFrame artifact={artifact} version={artifact.version} admin={admin} embedded />
      <ActionDialogs made={artifact.name} members={members} sessions={sessions} session={session} />
    </div>
  </Document>
);
