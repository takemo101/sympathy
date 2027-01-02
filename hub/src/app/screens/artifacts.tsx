// 共有アーティファクトの画面（F21）：ワークスペースの一覧・1 件の表示・発言からの保存
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, type LoaderFunctionArgs, type RouteObject, useLoaderData, useSearchParams } from 'react-router';
import { ActionForm } from '@/components/action-form';
import { ArtifactFrame } from '@/components/artifact-app';
import { ErrorAlert, Muted, Section, Short, ToneBadge } from '@/components/common';
import { DataTable, NoRows } from '@/components/data-table';
import { Page, useNav } from '@/components/layout';
import { Confirm, Modal } from '@/components/modal';
import { scopeName, Tabs } from '@/components/scope';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { get, post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { ARTIFACT_SIZE } from '../../../../shared/limit-text.ts';
import type { ArtifactList, ArtifactSource, ArtifactView } from '../../api/artifacts.ts';
import { ARTIFACT_NAME_MAX, type Artifact } from '../../artifacts.ts';
import { shortTime } from '../../format.ts';
import { artifactPath } from '../../paths.ts';

const SELECT = 'max-w-full rounded-lg border border-input bg-background px-2.5 py-1 text-sm';

/** HTML ファイルから、作るか版を足す（`artifact` が版を足す先。新しく作るなら null） */
function UploadForm({
  workspace,
  artifact,
  close,
}: {
  workspace: string;
  artifact: Artifact | null;
  close: () => void;
}) {
  return (
    <ActionForm action="/admin/api/artifacts" onDone={close} className="flex flex-col gap-3">
      <input type="hidden" name="workspace" value={workspace} />
      {artifact === null ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="artifact-name">名前</Label>
          <Input
            id="artifact-name"
            name="name"
            placeholder="例: 公開までのチェックリスト"
            maxLength={ARTIFACT_NAME_MAX}
            required
          />
        </div>
      ) : (
        <input type="hidden" name="id" value={artifact.id} />
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="artifact-upload">ファイル</Label>
        <Input id="artifact-upload" name="file" type="file" accept=".html,.htm,text/html" required />
      </div>
      <Muted>{`${ARTIFACT_SIZE} までの HTML ファイル 1 つ。`}</Muted>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>
          やめる
        </Button>
        <Button type="submit">{artifact === null ? '追加' : 'アップロード'}</Button>
      </div>
    </ActionForm>
  );
}

function ArtifactsScreen() {
  const { workspace, artifacts } = useLoaderData() as ArtifactList;
  const { nav } = useNav();
  const scope = { workspace, session: null };
  return (
    <Page title={scopeName(nav, scope) ?? 'アーティファクト'} tools={<Tabs scope={scope} view="artifacts" />}>
      <Section
        title="アーティファクト"
        count={artifacts.length}
        tools={
          <Modal
            title="アーティファクトを追加"
            trigger={
              <Button size="sm">
                <Plus />
                追加
              </Button>
            }
          >
            {(close) => <UploadForm workspace={workspace} artifact={null} close={close} />}
          </Modal>
        }
      >
        {artifacts.length === 0 ? (
          <NoRows>まだありません。エージェントに「公開して」と頼むか、HTML ファイルを追加します。</NoRows>
        ) : (
          <DataTable
            rows={artifacts}
            rowKey={(a) => a.id}
            href={(a) => artifactPath(a.id)}
            columns={[
              {
                head: '名前',
                cell: (a) => (
                  <Link to={artifactPath(a.id)} className="text-primary underline underline-offset-2">
                    {a.name}
                  </Link>
                ),
              },
              { head: '版', cell: (a) => <ToneBadge tone="off">版 {a.version}</ToneBadge> },
              { head: '更新', cell: (a) => <Short at={a.updatedAt} /> },
            ]}
          />
        )}
      </Section>
    </Page>
  );
}

function ArtifactScreen() {
  const data = useLoaderData() as ArtifactView;
  const { artifact, versions, version } = data;
  const { viewer } = useNav();
  const [, setParams] = useSearchParams();
  const [network, setNetwork] = useState(false);
  const revoke = useAction();
  const api = `/admin/api${artifactPath(artifact.id).slice('/admin'.length)}`;
  const allowed = artifact.network === version;
  const scope = { workspace: artifact.workspace, session: null };
  return (
    <Page title={artifact.name} tools={<Tabs scope={scope} view="artifacts" />} fill>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <select
          className={`${SELECT} mr-auto`}
          aria-label="版"
          value={version}
          onChange={(event) => setParams({ v: event.target.value })}
        >
          {versions.map((v) => (
            <option key={v.version} value={v.version}>
              版 {v.version}（{v.by}・{shortTime(v.at)}）
            </option>
          ))}
        </select>
        <Modal
          title="新しい版をアップロード"
          trigger={
            <Button variant="outline" size="sm">
              新しい版
            </Button>
          }
        >
          {(close) => <UploadForm workspace={artifact.workspace} artifact={artifact} close={close} />}
        </Modal>
        {artifact.network !== null && (
          <ToneBadge tone="warn">
            {allowed ? '外部通信を許可中' : `版 ${artifact.network} は外部通信を許可中`}
          </ToneBadge>
        )}
        {viewer.admin &&
          (allowed ? (
            <Button
              variant="outline"
              size="sm"
              disabled={revoke.pending}
              onClick={() => void revoke.run(() => post(`${api}/network`, { version: String(version) }))}
            >
              許可を取り消す
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setNetwork(true)}>
              外部通信を許可…
            </Button>
          ))}
        {viewer.admin && (
          <Confirm
            trigger={
              <Button variant="outline" size="sm" className="text-destructive">
                <Trash2 />
                削除…
              </Button>
            }
            title="このアーティファクトを削除しますか"
            action={`${api}/delete`}
            label="削除する"
          >
            <p>「{artifact.name}」のすべての版とデータを削除します。元に戻せません。</p>
          </Confirm>
        )}
      </div>
      <ErrorAlert text={revoke.error} />
      <ArtifactFrame
        key={`${artifact.id}:${version}:${artifact.network}`}
        data={data}
        {...(viewer.admin && { onAllow: () => setNetwork(true) })}
      />
      {viewer.admin && (
        <Modal title={`版 ${version} に外部通信を許可しますか`} open={network} onClose={() => setNetwork(false)}>
          {(close) => (
            <ActionForm action={`${api}/network`} onDone={close} className="flex flex-col gap-3">
              <p className="text-warning">
                <b>この版は、どの HTTPS の相手にも通信できるようになります。</b>
                共有の値や表の内容、このワークスペースの共有ファイルの中身も、外へ送れます。中身を確かめてから許可してください。
              </p>
              <Muted>許可はこの版だけです。新しい版には引き継ぎません。</Muted>
              <p>
                <a
                  className="underline"
                  href={`${artifactPath(artifact.id)}/source?v=${version}`}
                  target="_blank"
                  rel="noopener"
                >
                  この版の HTML を見る
                </a>
              </p>
              <input type="hidden" name="version" value={version} />
              <input type="hidden" name="allow" value="on" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={close}>
                  やめる
                </Button>
                <Button type="submit">許可する</Button>
              </div>
            </ActionForm>
          )}
        </Modal>
      )}
    </Page>
  );
}

function SaveScreen() {
  const source = useLoaderData() as ArtifactSource;
  return (
    <Page title="アーティファクトに保存">
      <ActionForm action="/admin/api/artifacts/from-message" className="flex max-w-md flex-col gap-3">
        <input type="hidden" name="message" value={source.message} />
        <input type="hidden" name="n" value={source.n} />
        {source.artifacts.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="save-to">保存先</Label>
            <select id="save-to" name="id" className={SELECT}>
              <option value="">新しく作る</option>
              {source.artifacts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} の新しい版
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="save-name">名前（新しく作るとき）</Label>
          <Input id="save-name" name="name" defaultValue={source.title} maxLength={ARTIFACT_NAME_MAX} />
        </div>
        <Button type="submit" className="self-start">
          保存
        </Button>
      </ActionForm>
    </Page>
  );
}

/** 画面の値は、`/admin/api` の同じ経路（と query） */
const load = ({ request }: LoaderFunctionArgs) => {
  const { pathname, search } = new URL(request.url);
  return get(`/admin/api${pathname.slice('/admin'.length)}${search}`);
};

export const artifactRoutes: RouteObject[] = [
  { path: '/admin/artifacts', loader: load, element: <ArtifactsScreen /> },
  { path: '/admin/artifacts/new', loader: load, element: <SaveScreen /> },
  { path: '/admin/artifacts/:id', loader: load, element: <ArtifactScreen /> },
];
