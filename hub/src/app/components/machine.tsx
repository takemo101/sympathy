// 端末 1 台の状態と設定の部品。端末の画面と、どの画面の上にも開くモーダルの両方で使う
import { useEffect, useState } from 'react';
import { ErrorAlert, Muted, Short, ToneBadge } from '@/components/common';
import { CopyBlock } from '@/components/copy-block';
import { useNav } from '@/components/layout';
import { Confirm, Modal } from '@/components/modal';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { get, post, reasonOf } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import type { KeyIssued, MachineData } from '../../api/machines.ts';
import { duration, jst, LINK } from '../../format.ts';
import type { MachineView } from '../../hub-types.ts';

export const LinkBadge = ({ link }: { link: MachineView['link'] }) => (
  <ToneBadge tone={LINK[link].tone}>{LINK[link].label}</ToneBadge>
);

export const Facts = ({ children }: { children: React.ReactNode }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [overflow-wrap:anywhere] [&>dt]:text-muted-foreground">
    {children}
  </dl>
);

/** モーダルの中の、区切った設定のまとまり */
export const Setting = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="grid justify-items-start gap-2 border-t pt-3">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
);

export const PasteCommand = ({ command }: { command: string }) => (
  <>
    <p className="mb-1">macOS：</p>
    <CopyBlock text={`pbpaste | ${command} && pbcopy </dev/null`} />
    <p className="mb-1">Linux：実行してから、鍵をコピーし直して貼り付け、Enter を押します（画面には出ません）。</p>
    <CopyBlock text={`(read -rs KEY && echo "$KEY" | ${command})`} />
  </>
);

export const Step = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mb-8">
    <h2 className="mb-3 text-sm font-semibold">{title}</h2>
    {children}
  </section>
);

/** 端末のキーと、その使い方。キーは今だけ見せる */
export function KeySteps({ name, machineKey, rekeyed }: { name: string; machineKey: string; rekeyed: boolean }) {
  return (
    <>
      <Step title="1. キーをコピーする">
        <p className="mb-2 text-destructive">このキーは今しか表示されません。</p>
        <CopyBlock text={machineKey} />
      </Step>
      <Step title={`2. ${name} にする端末でログインする`}>
        <PasteCommand command={`sympathy login ${location.origin}`} />
      </Step>
      {rekeyed ? (
        <p className="mb-3">前のキーは無効です。ログインすると再接続します。</p>
      ) : (
        <Step title="3. プロジェクトを登録して起動する">
          <CopyBlock text={'sympathy add <フォルダ> --agent claude\nsympathy daemon'} />
        </Step>
      )}
    </>
  );
}

/** 端末の状態の一覧 */
export function MachineFacts({ machine: m, now }: { machine: MachineView; now: number }) {
  return (
    <Facts>
      <dt>状態</dt>
      <dd>
        <LinkBadge link={m.link} />
        {m.lastSeenAt !== null && (
          <span className="text-muted-foreground">（最終応答 {duration(now - m.lastSeenAt)}前）</span>
        )}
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
    </Facts>
  );
}

/** 持ち主だけが変えられる設定。選んだらすぐ保存する */
export function OwnSettings({ machine: m, show }: { machine: MachineView; show: (key: string) => void }) {
  const { run, pending, error } = useAction();
  const api = `/admin/api/machines/${encodeURIComponent(m.name)}`;
  // 応答の移り先は使わない（開いている画面を移らず、値だけ読み直す）
  const save = (path: string, body: Record<string, string>) =>
    void run(async () => {
      await post(`${api}/${path}`, body);
      return undefined;
    });
  const toggle = (field: 'reach' | 'manage', label: string) => (
    <Label className="flex items-center gap-2">
      <Switch
        checked={m[field]}
        disabled={pending}
        aria-label={label}
        onCheckedChange={(on) => save(field, { [field]: on ? 'on' : 'off' })}
      />
      {m[field] ? '許可' : '不可'}
    </Label>
  );
  return (
    <>
      <ErrorAlert text={error} />
      <Setting title="端末のキー">
        <Muted>発行日 {jst(m.keyAt).slice(0, 10)}</Muted>
        <Label htmlFor="days">自動更新</Label>
        <select
          id="days"
          className="h-8 rounded-lg border bg-background px-2 text-sm"
          value={m.rotateDays}
          disabled={pending}
          onChange={(event) => save('rotation', { days: event.target.value })}
        >
          {[...new Set([7, 30, 90, 0, m.rotateDays])].map((days) => (
            <option key={days} value={days}>
              {days === 0 ? 'しない' : `${days} 日ごと`}
            </option>
          ))}
        </select>
        <Confirm
          trigger={
            <Button variant="outline" size="sm">
              キーを再発行…
            </Button>
          }
          title={`端末 ${m.name} のキーを再発行しますか`}
          action={`${api}/rekey`}
          label="再発行する"
          onDone={(result) => show((result as KeyIssued).key)}
        >
          いまのキーはすぐ無効になり、新しいキーでログインするまで接続できません。この端末が送った未完了の依頼は取り消されます。
        </Confirm>
      </Setting>
      <Setting title="他の端末への依頼">
        {toggle('reach', `${m.name} から他の端末への依頼を許可する`)}
        <Muted>この端末のコマンドやエージェントから、他の端末へ依頼できます。</Muted>
      </Setting>
      <Setting title="ワークスペースの操作">
        {toggle('manage', `${m.name} からワークスペースの操作を許可する`)}
        <Muted>この端末のコマンドから、ワークスペースを作成・設定できます。他の端末への指示も変えられます。</Muted>
      </Setting>
    </>
  );
}

/** 失効の確認の文 */
export const REVOKE_NOTE = (name: string) =>
  `接続を切り、キーを無効にします。${name} の未完了の依頼は取り消されます。元に戻せません。`;

/** 開いている画面の上に出す、端末のモーダル。再発行したキーと失効も、この中で終える */
export function MachineDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const { nav } = useNav();
  const [data, setData] = useState<MachineData | { error: string } | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  // 操作の後は移動先と端末の状態（nav）を読み直すので、それに合わせて取り直す
  // biome-ignore lint/correctness/useExhaustiveDependencies: nav は取り直しの合図
  useEffect(() => {
    let left = false;
    get<MachineData>(`/admin/api/machines/${encodeURIComponent(name)}`).then(
      (next) => !left && setData(next),
      (e) => !left && setData({ error: reasonOf(e) }),
    );
    return () => {
      left = true;
    };
  }, [name, nav]);

  return (
    <Modal
      title={issued === null ? `端末 ${name}` : `端末 ${name} のキーを再発行しました`}
      open
      onClose={onClose}
      // キーを見せている間は、外を押したり Esc で、うっかり閉じない
      sticky={issued !== null}
      className="max-h-[85dvh] overflow-y-auto"
    >
      {issued !== null ? (
        <KeySteps name={name} machineKey={issued} rekeyed />
      ) : data === null ? (
        <Muted>読み込んでいます…</Muted>
      ) : 'error' in data ? (
        <Muted>{data.error}</Muted>
      ) : (
        <>
          <MachineFacts machine={data.machine} now={data.now} />
          {data.machine.mine && <OwnSettings machine={data.machine} show={setIssued} />}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {issued === null && data !== null && !('error' in data) && (
          <Confirm
            trigger={<Button variant="destructive">失効…</Button>}
            title={`端末 ${name} を失効しますか`}
            action={`/admin/api/machines/${encodeURIComponent(name)}/revoke`}
            label="失効する"
            stay
            onDone={onClose}
          >
            {REVOKE_NOTE(name)}
          </Confirm>
        )}
        <Button variant="outline" onClick={onClose}>
          閉じる
        </Button>
      </div>
    </Modal>
  );
}
