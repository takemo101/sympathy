import { NAME_PATTERN } from '../../../shared/protocol.ts';
import type { MachineView } from '../hub-types.ts';
import { LINK, Modal } from './layout.tsx';
import { duration, jst, Short } from './view-common.tsx';

export const MachineTable = ({ machines, now, owners }: { machines: MachineView[]; now: number; owners: boolean }) => (
  <table>
    <thead>
      <tr>
        <th>名前</th>
        {owners && <th>持ち主</th>}
        <th>状態</th>
        <th>最終応答</th>
        <th>接続・切断</th>
        <th>バージョン</th>
        <th>他の端末への依頼</th>
      </tr>
    </thead>
    <tbody>
      {machines.map((m) => (
        // 行のどこを押しても、設定を開く（`client/ui.ts`）。スクリプトがなくても、名前のリンクで開ける
        <tr data-href={`/admin/machines/${m.name}`}>
          <td data-label="名前">
            <a href={`/admin/machines/${m.name}`} title={`${m.name} の設定`}>
              {m.name}
            </a>
          </td>
          {owners && (
            <td class="keep" data-label="持ち主">
              {m.ownerName}
            </td>
          )}
          <td data-label="状態">
            <span class={`badge ${LINK[m.link].tone}`}>{LINK[m.link].label}</span>
          </td>
          <td data-label="最終応答">{m.lastSeenAt === null ? '—' : `${duration(now - m.lastSeenAt)}前`}</td>
          <td data-label="時刻">
            <LinkChange machine={m} />
          </td>
          <td data-label="バージョン">{m.version ?? '—'}</td>
          <td class="keep" data-label="他への依頼">
            {m.reach ? <span class="badge warn">許可</span> : <span class="muted">不可</span>}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

const LinkChange = ({ machine }: { machine: MachineView }) =>
  machine.changedAt === null ? (
    <span>—</span>
  ) : (
    <span>
      {machine.link === 'offline' ? '切断 ' : '接続 '}
      <Short at={machine.changedAt} />
    </span>
  );

/** 端末 1 台の状態と設定。保存すると、開いたまま描き直す */
export const MachineSettings = ({ machine: m, now }: { machine: MachineView; now: number }) => (
  <Modal id="machine" title={`端末 ${m.name}`} open back="/admin">
    <dl>
      <dt>状態</dt>
      <dd>
        <span class={`badge ${LINK[m.link].tone}`}>{LINK[m.link].label}</span>
        {m.lastSeenAt !== null && <span class="muted">（最終応答 {duration(now - m.lastSeenAt)}前）</span>}
      </dd>
      <dt>{m.link === 'offline' ? '切断した時刻' : '接続した時刻'}</dt>
      <dd>{m.changedAt === null ? '—' : <Short at={m.changedAt} />}</dd>
      <dt>バージョン</dt>
      <dd>{m.version ?? '—'}</dd>
      <dt>追加日</dt>
      <dd>{jst(m.createdAt).slice(0, 10)}</dd>
      {!m.mine && (
        <>
          <dt>持ち主</dt>
          <dd>{m.ownerName}</dd>
        </>
      )}
    </dl>
    {m.mine && <OwnSettings machine={m} />}
    <div class="modal-actions">
      <a class="button quiet remove" href={`/admin/machines/${m.name}/revoke`}>
        失効…
      </a>
      <a class="button quiet" href="/admin">
        閉じる
      </a>
    </div>
  </Modal>
);

/** 持ち主だけが変えられる設定 */
const OwnSettings = ({ machine: m }: { machine: MachineView }) => (
  <>
    <section class="setting">
      <h3>端末のキー</h3>
      <p class="muted">発行日 {jst(m.keyAt).slice(0, 10)}</p>
      <form method="post" action={`/admin/machines/${m.name}/rotation`} data-autosubmit>
        <label for="days">自動更新</label>
        <div class="button-row">
          <select id="days" name="days">
            {[...new Set([7, 30, 90, 0, m.rotateDays])].map((days) => (
              <option value={days} selected={days === m.rotateDays}>
                {days === 0 ? 'しない' : `${days} 日ごと`}
              </option>
            ))}
          </select>
          <button type="submit" class="quiet sm">
            保存
          </button>
        </div>
      </form>
      <button type="button" class="quiet sm" popovertarget="rekey">
        キーを再発行…
      </button>
    </section>
    <section class="setting">
      <h3>他の端末への依頼</h3>
      <form method="post" action={`/admin/machines/${m.name}/reach`}>
        <input type="hidden" name="reach" value={m.reach ? 'off' : 'on'} />
        <button
          type="submit"
          class="switch"
          role="switch"
          aria-checked={m.reach ? 'true' : 'false'}
          aria-label={`${m.name} から他の端末への依頼を許可する`}
        >
          <span aria-hidden="true" />
          {m.reach ? '許可' : '不可'}
        </button>
      </form>
      <p class="muted">この端末のコマンドやエージェントから、他の端末へ依頼できます。</p>
    </section>
    <section class="setting">
      <h3>ワークスペースの操作</h3>
      <form method="post" action={`/admin/machines/${m.name}/manage`}>
        <input type="hidden" name="manage" value={m.manage ? 'off' : 'on'} />
        <button
          type="submit"
          class="switch"
          role="switch"
          aria-checked={m.manage ? 'true' : 'false'}
          aria-label={`${m.name} からワークスペースの操作を許可する`}
        >
          <span aria-hidden="true" />
          {m.manage ? '許可' : '不可'}
        </button>
      </form>
      <p class="muted">この端末のコマンドから、ワークスペースを作成・設定できます。他の端末への指示も変えられます。</p>
    </section>
    <Modal id="rekey" title={`端末 ${m.name} のキーを再発行しますか`}>
      <p>
        いまのキーはすぐ無効になり、新しいキーでログインするまで接続できません。この端末が送った未完了の依頼は取り消されます。
      </p>
      <form class="modal-actions" method="post" action={`/admin/machines/${m.name}/rekey`}>
        <button type="button" class="quiet" popovertarget="rekey" popovertargetaction="hide">
          やめる
        </button>
        <button type="submit" class="danger">
          再発行する
        </button>
      </form>
    </Modal>
  </>
);

export const AddMachine = ({ error }: { error: string | null }) => (
  <Modal id="add-machine" title="端末を追加" error={error ?? undefined} open back="/admin">
    <form method="post" action="/admin/machines">
      <label for="name">端末の名前</label>
      <input
        id="name"
        name="name"
        placeholder="例: macbook"
        // pattern 属性は v フラグで解釈されるので、文字クラスの中の `-` は逃がす
        pattern={NAME_PATTERN.replace('_-', '_\\-')}
        title="半角の英小文字・数字・_・-（32 文字まで）"
        autocapitalize="none"
        autocomplete="off"
        required
        autofocus
      />
      <p class="muted">半角の英小文字・数字・_・-（32 文字まで）</p>
      <div class="modal-actions">
        <a class="button quiet" href="/admin">
          やめる
        </a>
        <button type="submit">端末を追加</button>
      </div>
    </form>
  </Modal>
);

export const Revoke = ({ name }: { name: string }) => (
  <Modal id="revoke" title={`端末 ${name} を失効しますか`} open back={`/admin/machines/${name}`}>
    <p>接続を切り、キーを無効にします。{name} の未完了の依頼は取り消されます。元に戻せません。</p>
    <form class="modal-actions" method="post" action={`/admin/machines/${name}/revoke`}>
      <a class="button quiet" href={`/admin/machines/${name}`}>
        やめる
      </a>
      <button class="danger" type="submit">
        失効する
      </button>
    </form>
  </Modal>
);
