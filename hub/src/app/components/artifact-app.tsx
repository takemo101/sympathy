// アーティファクトのアプリの表示：通信を止めた知らせ・隔離した枠・本人の確認。枠との橋渡しは lib/artifact/bridge.ts。
// ページ（screens/artifacts.tsx）と、会話から開くモーダル（viewer.tsx）で同じものを使う
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { get, reasonOf } from '@/lib/api';
import type { SendTarget } from '@/lib/artifact/actions';
import { bridge } from '@/lib/artifact/bridge';
import { type Asking, type Confirm, startConfirm } from '@/lib/artifact/confirm';
import type { ArtifactView } from '../../api/artifacts.ts';
import { artifactPath } from '../../paths.ts';
import { ConfirmDialog } from './artifact-confirm.tsx';
import { Muted } from './common.tsx';
import { useNav } from './layout.tsx';

/** 最新の版を出す。版の切り替えや管理は、ページにある */
export function ArtifactApp({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<ArtifactView | { error: string } | null>(null);
  useEffect(() => {
    let left = false;
    setLoaded(null);
    get<ArtifactView>(`/admin/api${artifactPath(id).slice('/admin'.length)}`).then(
      (data) => !left && setLoaded(data),
      (e) => !left && setLoaded({ error: reasonOf(e) }),
    );
    return () => {
      left = true;
    };
  }, [id]);
  if (loaded === null) return <Muted className="p-4">読み込んでいます…</Muted>;
  if ('error' in loaded) return <Muted className="p-4">{loaded.error}</Muted>;
  return <ArtifactFrame key={`${loaded.artifact.id}:${loaded.version}`} data={loaded} />;
}

/** 1 つの版の枠。版を変えるときは `key` で作り直す。`onAllow` は、この画面から外部通信を許可できる時だけ渡す */
export function ArtifactFrame({ data, onAllow }: { data: ArtifactView; onAllow?: () => void }) {
  const { admin } = useNav().viewer;
  const { artifact, version } = data;
  const box = useRef<HTMLDivElement>(null);
  const [hosts, setHosts] = useState<string[]>([]);
  const [asking, setAsking] = useState<Asking | null>(null);
  const abandon = useRef(() => {});
  const confirm = useCallback<Confirm>((ask) => {
    const started = startConfirm(box.current, ask, setAsking);
    // 断られた要求が、出している確認の後始末を上書きしないように
    if (started.abandon !== null) abandon.current = started.abandon;
    return started.done;
  }, []);
  // 送信先の初期値は、送るたびに進む。読み直しても、枠は作り直さない
  const target = useRef<SendTarget>({
    made: artifact.name,
    members: data.members,
    sessions: data.sessions,
    session: data.session,
  });
  useEffect(() => {
    if (box.current === null) return;
    const stop = bridge(box.current, {
      id: artifact.id,
      version,
      confirm,
      target: target.current,
      onBlocked: setHosts,
    });
    return () => {
      stop();
      abandon.current();
    };
  }, [artifact.id, version, confirm]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {artifact.network !== version && hosts.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-warning bg-warning/15 px-4 py-2 text-sm"
          role="alert"
          data-blocked
        >
          <p className="min-w-0 [overflow-wrap:anywhere]">
            <b className="mr-2 text-warning">このアプリの外部通信を止めています。</b>
            <span>{`接続先: ${hosts.join('、')}`}</span>
            {!admin && ' 使うには、管理者に許可を依頼してください。'}
            {admin && onAllow === undefined && ' 許可は「ページで開く」から行えます。'}
          </p>
          {admin && onAllow !== undefined && (
            <Button size="sm" onClick={onAllow}>
              許可する…
            </Button>
          )}
        </div>
      )}
      <div ref={box} className="min-h-0 flex-1" />
      {asking !== null && <ConfirmDialog asking={asking} />}
    </div>
  );
}
