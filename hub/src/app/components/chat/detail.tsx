// 会話の右のパネル：参加者・設定・ファイル
import { ChevronRight, Pencil, Trash2 } from 'lucide-react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorAlert, Muted } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { FileLink, useViewer } from '@/components/viewer';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { OWNER } from '../../../../../shared/protocol.ts';
import { previewKind } from '../../../files.ts';
import { formatSize } from '../../../format.ts';
import type { ChatThread, SharedFile } from '../../../hub-types.ts';
import { artifactPath, artifactsPath, chatPath, filePath, scopeQuery } from '../../../paths.ts';
import { formatAddress } from '../../../store-types.ts';
import { apiPath } from './api-path.ts';
import { MemberActions, Members, ModelChoices } from './members.tsx';
import type { Current, Shown } from './modals.tsx';

const Part = ({ children }: { children: ReactNode }) => (
  <section className="border-b py-5 last:border-b-0">{children}</section>
);

const H2 = ({ id, children }: { id?: string; children: ReactNode }) => (
  <h2 id={id} className="mb-3 flex items-center gap-2 text-sm font-bold [font-feature-settings:'palt']">
    {children}
  </h2>
);

const H3 = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-4 mb-1 text-xs font-semibold text-muted-foreground first:mt-0">{children}</h3>
);

const More = ({ to }: { to: string }) => (
  <Button asChild variant="ghost" size="sm" className="mt-1">
    <Link to={to}>
      すべて見る
      <ChevronRight />
    </Link>
  </Button>
);

/** ワークスペースの共有ファイル（F31）。「添える」は、入力欄に `#名前` を足す */
const SharedList = ({
  files,
  insert,
}: {
  files: readonly SharedFile[];
  /** 参加者がいなければ、入力欄がないので null */
  insert: ((name: string) => void) | null;
}) => (
  <ul aria-label="共有ファイル">
    {files.length === 0 ? (
      <li className="text-muted-foreground">まだありません。</li>
    ) : (
      files.map((file) => (
        <li key={file.name} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/5">
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <FileLink file={{ id: file.fileId, name: file.name }} className="hover:underline">
              <i aria-hidden="true" className="mr-0.5 font-bold text-primary not-italic">
                #
              </i>
              {file.name}
            </FileLink>
            <small className="block text-muted-foreground">
              版 {file.version}・{formatSize(file.size)}
            </small>
          </div>
          {insert !== null && (
            <Button
              variant="ghost"
              size="sm"
              className="text-primary"
              aria-label={`${file.name} を指示に添える`}
              onClick={() => insert(file.name)}
            >
              添える
            </Button>
          )}
        </li>
      ))
    )}
  </ul>
);

/** このセッションに添えられたファイル */
const SessionFiles = ({ files }: { files: ChatThread['files'] }) => (
  <ul aria-label="このセッションの添付">
    {files.length === 0 ? (
      <li className="text-muted-foreground">まだありません。</li>
    ) : (
      files.map((file) => {
        const from = formatAddress(file.uploader);
        return (
          <li key={file.id} className="flex flex-col py-1.5 [overflow-wrap:anywhere]">
            {previewKind(file.type) === 'image' && (
              <img
                src={filePath(file.id)}
                alt=""
                loading="lazy"
                className="mb-0.5 max-h-32 w-full rounded-md object-cover"
              />
            )}
            <FileLink file={file} className="hover:underline">
              {file.name}
            </FileLink>
            <small className="text-muted-foreground">
              {formatSize(file.size)}・{from === OWNER ? 'あなた' : from}
            </small>
          </li>
        );
      })
    )}
  </ul>
);

/** 選ぶとすぐ保存する */
const Models = ({ current, thread, path }: { current: Current; thread: ChatThread; path: string }) => {
  const { run, error } = useAction();
  const save = (event: FormEvent<HTMLFormElement>) => {
    const data = new FormData(event.currentTarget);
    void run(() => post(`${apiPath(path)}/models`, data));
  };
  const inherited = (value: string) => (value === '' ? 'エージェントの既定' : `ワークスペース（${value}）`);
  return (
    <Part>
      <H2>モデルと思考の深さ</H2>
      <ErrorAlert text={error} />
      <form onChange={save} onSubmit={(event) => event.preventDefault()}>
        {current.members.map((member) => {
          const override = thread.models[member.address];
          return (
            <fieldset
              key={member.address}
              className="mb-2 min-w-0 rounded-xl border bg-card p-3 shadow-xs disabled:opacity-60"
              disabled={!member.mine}
            >
              <legend className="sr-only">{member.address}</legend>
              <p aria-hidden="true" className="mb-2 text-xs font-semibold [overflow-wrap:anywhere]">
                {member.address}
              </p>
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
      </form>
      <Muted>このセッションの次の依頼から使います。</Muted>
    </Part>
  );
};

const Talk = ({ on, path }: { on: boolean; path: string }) => {
  const { run, pending, error } = useAction();
  return (
    <Part>
      <H2 id="talk-title">端末どうしの会話</H2>
      <ErrorAlert text={error} />
      <div className="flex items-center gap-2">
        <Switch
          checked={on}
          disabled={pending}
          aria-labelledby="talk-title"
          className="data-checked:bg-warning"
          onCheckedChange={(next) => run(() => post(`${apiPath(path)}/talk`, { talk: next ? 'on' : 'off' }))}
        />
        <span>{on ? 'オン' : 'オフ'}</span>
      </div>
      <Muted className="mt-2">
        {on
          ? 'エージェントどうしで相談できます。利用枠を使います（1 回の指示につき依頼 20 件まで）。'
          : 'エージェントはあなたにだけ返信します。'}
      </Muted>
    </Part>
  );
};

const Artifacts = ({ current }: { current: Current }) => {
  const viewer = useViewer();
  /** 会話を離れずに開く。修飾キーや中クリックは、新しいタブ */
  const open = (event: MouseEvent, artifact: { id: string; name: string }) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    viewer.openArtifact(artifact);
  };
  return (
    <Part>
      <H2>アーティファクト</H2>
      {current.artifacts.length === 0 ? (
        <Muted>会話の HTML は「保存」で追加できます。</Muted>
      ) : (
        <ul>
          {current.artifacts.slice(0, 5).map((a) => (
            <li key={a.id} className="flex items-baseline gap-2 py-0.5">
              <a
                href={artifactPath(a.id)}
                className="min-w-0 text-primary [overflow-wrap:anywhere] hover:underline"
                onClick={(event) => open(event, a)}
              >
                {a.name}
              </a>
              <span className="whitespace-nowrap text-muted-foreground">版 {a.version}</span>
            </li>
          ))}
        </ul>
      )}
      <More to={artifactsPath(current.workspace.id)} />
    </Part>
  );
};

/** このセッションの参加者・設定・ファイルをまとめる。設定はここに足す */
export function Detail({
  current,
  thread,
  admin,
  open,
  insert,
}: {
  current: Current;
  thread: ChatThread;
  admin: boolean;
  open: (modal: Shown) => void;
  insert: (name: string) => void;
}) {
  const path = chatPath(current.workspace.id, thread.session.id);
  return (
    <>
      <Part>
        <H2>
          参加者
          <span className="rounded-full bg-foreground/5 px-2 text-xs font-semibold text-muted-foreground">
            {current.members.length}
          </span>
        </H2>
        <Members members={current.members} />
        <div className="mt-3">
          <MemberActions members={current.members} open={open} />
        </div>
        {current.workspace.instructions !== '' && (
          <Muted className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{current.workspace.instructions}</Muted>
        )}
      </Part>
      {current.members.length > 0 && <Models current={current} thread={thread} path={path} />}
      <Talk on={thread.session.talk} path={path} />
      <Artifacts current={current} />
      <Part>
        <H2>ファイル</H2>
        <H3>共有ファイル</H3>
        <SharedList files={thread.shared} insert={current.members.length > 0 ? insert : null} />
        <H3>このセッションの添付</H3>
        <SessionFiles files={thread.files} />
        <More to={`/admin/files${scopeQuery({ workspace: current.workspace.id, session: thread.session.id })}`} />
      </Part>
      <Part>
        <H2>このセッション</H2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => open('rename')}>
            <Pencil />
            名前を変更
          </Button>
          {admin && (
            <Button variant="outline" size="sm" className="text-destructive" onClick={() => open('delete')}>
              <Trash2 />
              削除…
            </Button>
          )}
        </div>
      </Part>
    </>
  );
}
