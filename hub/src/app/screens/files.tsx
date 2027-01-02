// ファイルの一覧（使用量・共有ファイル・添付ファイル）と、ファイルを 1 つ見る画面（F35）
import { Download, Paperclip, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, type RouteObject, useLoaderData, useNavigate, useRevalidator } from 'react-router';
import { ErrorAlert, Muted, Section } from '@/components/common';
import { DataTable, NoRows } from '@/components/data-table';
import { FileBody, fillsViewer } from '@/components/file-body';
import { Page, useNav } from '@/components/layout';
import { Confirm, Modal } from '@/components/modal';
import { ScopedPage, useScope } from '@/components/scope';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FileLink } from '@/components/viewer';
import { ApiError, get, post, reasonOf } from '@/lib/api';
import { TOO_LARGE, UPLOAD_FAILED, uploadFile } from '@/lib/upload';
import { FILE_SIZE } from '../../../../shared/limit-text.ts';
import { LIMITS, OWNER } from '../../../../shared/protocol.ts';
import type { FilesData, FileViewData, ListedFile, SharedListing } from '../../api/files.ts';
import { formatSize, jst, shortTime } from '../../format.ts';
import type { Scope, SharedFile } from '../../hub-types.ts';
import { filePath, scopeQuery } from '../../paths.ts';

const total = (files: readonly { size: number }[]): string => formatSize(files.reduce((sum, f) => sum + f.size, 0));

/** 共有ファイルの追加と新しい版：ファイルを `/admin/files` に上げてから、ID を載せて保存する */
function Upload({
  query,
  file,
  close,
  refused,
}: {
  query: string;
  /** 新しい版を足すファイル。追加なら null */
  file: SharedFile | null;
  close: () => void;
  /** 保存を断られた理由。節に出す */
  refused: (reason: string | null) => void;
}) {
  const { revalidate } = useRevalidator();
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const chosen = (event.currentTarget.elements.namedItem('content') as HTMLInputElement).files?.[0];
    if (chosen === undefined) return;
    if (chosen.size > LIMITS.file) return setNote(TOO_LARGE);
    // 追加は、選んだファイルの名前。新しい版は、共有ファイルの名前のまま
    const name = file?.name ?? chosen.name;
    setPending(true);
    setNote(null);
    refused(null);
    try {
      const uploaded = await uploadFile(chosen, name);
      if ('error' in uploaded) {
        setNote(uploaded.error);
        return setPending(false);
      }
      await post(`/admin/api/shared${query}`, { name, file: uploaded.id, base: String(file?.version ?? '') });
    } catch (e) {
      if (!(e instanceof ApiError)) {
        setNote(UPLOAD_FAILED);
        return setPending(false);
      }
      refused(reasonOf(e));
    }
    // 断られたとき（ほかの人が先に新しい版を足した、など）も、一覧を読み直す
    close();
    await revalidate();
  };
  const input = `shared-file-${file?.fileId ?? 'new'}`;
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Label htmlFor={input}>ファイル</Label>
      <Input id={input} name="content" type="file" required />
      <Muted>
        {file === null ? 'ファイルの名前が、そのまま共有ファイルの名前になります。' : '名前は変わりません。'}
        {FILE_SIZE} まで。
      </Muted>
      <ErrorAlert text={note} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          やめる
        </Button>
        <Button type="submit" disabled={pending}>
          {file === null ? '追加' : 'アップロード'}
        </Button>
      </div>
    </form>
  );
}

const Remove = ({ name }: { name: string }) => (
  <Button variant="ghost" size="icon-sm" aria-label={`${name} を削除`} title="削除…">
    <Trash2 />
  </Button>
);

function SharedSection({ scope, shared }: { scope: Scope; shared: SharedListing }) {
  const { viewer } = useNav();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const query = scopeQuery(scope);
  const { history } = shared;
  return (
    <Section
      title="共有ファイル"
      count={shared.files.length}
      tools={
        <Modal
          title="共有ファイルを追加"
          trigger={
            <Button size="sm">
              <Plus />
              追加
            </Button>
          }
        >
          {(close) => <Upload query={query} file={null} close={close} refused={setError} />}
        </Modal>
      }
    >
      <Muted className="mb-3">
        消すまで残ります。依頼の本文に <code>#名前</code> と書くと最新の版を添えます（直近の {LIMITS.sharedVersions}{' '}
        版を保管）。
      </Muted>
      <ErrorAlert text={error} />
      {shared.files.length === 0 ? (
        <NoRows>このワークスペースの共有ファイルは、まだありません。</NoRows>
      ) : (
        <DataTable
          rows={shared.files}
          rowKey={(file) => file.name}
          columns={[
            {
              head: '名前',
              cell: (file) => (
                <FileLink file={{ id: file.fileId, name: file.name, size: file.size }} className="hover:underline">
                  <i aria-hidden="true" className="mr-1 font-bold text-primary not-italic">
                    #
                  </i>
                  {file.name}
                </FileLink>
              ),
            },
            {
              head: '最新の版',
              cell: (file) => (
                <span>
                  <Badge variant="secondary">版 {file.version}</Badge>{' '}
                  <span className="whitespace-nowrap text-muted-foreground">
                    {file.by}・{shortTime(file.updatedAt)}
                  </span>
                </span>
              ),
            },
            { head: '大きさ', cell: (file) => formatSize(file.size), className: 'whitespace-nowrap' },
            {
              head: '操作',
              cell: (file) => (
                <div className="flex flex-wrap justify-end gap-1">
                  <Modal
                    title={`${file.name} の新しい版`}
                    trigger={
                      <Button variant="outline" size="sm">
                        新しい版
                      </Button>
                    }
                  >
                    {(close) => <Upload query={query} file={file} close={close} refused={setError} />}
                  </Modal>
                  <Button asChild variant="ghost" size="sm">
                    <Link to={`/admin/files${query}&${new URLSearchParams({ history: file.name })}`}>履歴</Link>
                  </Button>
                  {viewer.admin && (
                    <Confirm
                      trigger={<Remove name={file.name} />}
                      title="この共有ファイルを削除しますか"
                      action={`/admin/api/shared/delete${query}`}
                      body={{ name: file.name }}
                      label="削除する"
                    >
                      {file.name} のすべての版を削除します。元に戻せません。
                    </Confirm>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}
      {history !== null && (
        <Modal title={`${history.name} の版`} open onClose={() => void navigate(`/admin/files${query}`)}>
          {history.versions.length === 0 ? (
            <p>このファイルは削除されたか、存在しません。</p>
          ) : (
            <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
              {history.versions.map((v) => (
                <li key={v.version} className="flex flex-wrap items-baseline gap-2">
                  <FileLink
                    file={{ id: v.fileId, name: history.name, size: v.size }}
                    className="text-primary hover:underline"
                  >
                    版 {v.version}
                  </FileLink>
                  <span className="text-muted-foreground">
                    {v.by}・{shortTime(v.at)}・{formatSize(v.size)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </Section>
  );
}

function FilesPage() {
  const data = useLoaderData() as FilesData;
  const { viewer } = useNav();
  const scope = useScope();
  const { files, shared, used } = data;
  const query = scopeQuery(scope);
  const columns = [
    {
      head: '名前',
      cell: (file: ListedFile) => (
        <FileLink file={file} className="inline-flex items-center gap-2 hover:underline">
          <Paperclip aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          {file.name}
        </FileLink>
      ),
    },
    { head: '大きさ', cell: (file: ListedFile) => formatSize(file.size), className: 'whitespace-nowrap' },
    {
      head: '送り主',
      cell: (file: ListedFile) => (file.from === OWNER ? (viewer.team ? '画面から' : 'あなた') : file.from),
    },
    {
      head: '削除される日',
      cell: (file: ListedFile) => jst(file.expiresAt).slice(0, 10),
      className: 'whitespace-nowrap',
    },
    {
      head: '操作',
      cell: (file: ListedFile) =>
        viewer.admin && (
          <div className="flex justify-end">
            <Confirm
              trigger={<Remove name={file.name} />}
              title="このファイルを削除しますか"
              action={`/admin/api/files/${encodeURIComponent(file.id)}/delete${query}`}
              label="削除する"
            >
              {file.name} を削除します。元に戻せません。
            </Confirm>
          </div>
        ),
    },
  ];
  return (
    <ScopedPage view="files">
      <section className="mb-8 flex flex-col gap-1">
        <p>
          使用量 <b>{formatSize(used)}</b> / {formatSize(LIMITS.storage)}
          <span className="text-muted-foreground">（全体の合計）</span>
        </p>
        <meter
          className="my-1.5 block h-2 w-full max-w-sm overflow-hidden rounded-full bg-secondary [appearance:none] [&::-moz-meter-bar]:bg-primary [&::-webkit-meter-bar]:h-2 [&::-webkit-meter-bar]:rounded-full [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-secondary [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-primary"
          min={0}
          max={LIMITS.storage}
          value={used}
          aria-label="保管の使用量"
        />
        <Muted>
          {shared === null
            ? '共有ファイルは、ワークスペースを選ぶと表示します。'
            : `この範囲：共有ファイル ${shared.files.length} 件（${total(shared.files)}）・添付ファイル ${files.length} 件（${total(files)}）`}
        </Muted>
      </section>
      {scope !== null && shared !== null && <SharedSection key={scope.workspace} scope={scope} shared={shared} />}
      <Section title="添付ファイル" count={files.length}>
        <Muted className="mb-3">発言に添えたファイルです。{LIMITS.fileDays} 日で自動的に削除されます。</Muted>
        {files.length === 0 ? (
          <NoRows>
            {scope === null ? '保管しているファイルはありません。' : 'この範囲の発言に添えられたファイルはありません。'}
          </NoRows>
        ) : (
          <DataTable rows={files} rowKey={(file) => file.id} columns={columns} />
        )}
      </Section>
    </ScopedPage>
  );
}

function FileViewPage() {
  const file = useLoaderData() as FileViewData;
  const fill = fillsViewer(file.content);
  return (
    <Page
      title={file.name}
      fill={fill}
      tools={
        <Button asChild size="sm" className="ml-auto">
          <a href={filePath(file.id)} download={file.name}>
            <Download />
            ダウンロード
          </a>
        </Button>
      }
    >
      <p className={fill ? 'border-b px-3 py-1 text-sm' : 'mb-3 text-sm'}>
        <Link to="/admin/files" className="text-primary hover:underline">
          ← ファイルの一覧
        </Link>
        <span className="ml-2 text-muted-foreground">{formatSize(file.size)}</span>
      </p>
      <FileBody file={file} />
    </Page>
  );
}

export const fileRoutes: RouteObject[] = [
  {
    path: '/admin/files',
    loader: ({ request }) => get<FilesData>(`/admin/api/files${new URL(request.url).search}`),
    element: <FilesPage />,
  },
  {
    path: '/admin/files/:id/view',
    loader: ({ params }) => get<FileViewData>(`/admin/api/files/${encodeURIComponent(params.id ?? '')}/view`),
    element: <FileViewPage />,
  },
];
