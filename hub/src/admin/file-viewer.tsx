// ファイルを 1 つ見る画面（F35）。中身は非信頼：文字はエスケープして出し、HTML は隔離した枠だけで動かす
import { type ParsedTable, parseTable } from '../csv.ts';
import type { StoredFile } from '../files.ts';
import { formatSize } from '../format.ts';
import { VIEW_LIMIT, type ViewKind } from '../view-kind.ts';
import { Page, type Shell } from './layout.tsx';
import { filePath, framePath, pdfPath } from './paths.ts';

/** 読み取った中身。`lossy` は、UTF-8 として読めない箇所があった */
export interface FileText {
  readonly text: string;
  readonly lossy: boolean;
}

const Table = ({ rows, truncated }: ParsedTable) => {
  const [head, ...body] = rows;
  if (head === undefined) return <p class="muted">中身がありません。</p>;
  return (
    <div class="tablewrap csv">
      {truncated && <p class="muted">大きな表なので、途中まで表示しています。全部はダウンロードして見てください。</p>}
      <table>
        <thead>
          <tr>
            {head.map((value) => (
              <th>{value}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row) => (
            <tr>
              {row.map((value) => (
                <td>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const Content = ({ file, view, content }: { file: StoredFile; view: ViewKind; content: FileText | null }) => {
  const src = filePath(file.id);
  switch (view.kind) {
    case 'image':
    // SVG は `<img>` でだけ出す（中のスクリプトは動かず、外も読まない）
    case 'svg':
      return <img class="viewed" src={src} alt={file.name} />;
    case 'video':
      // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
      return <video class="viewed" src={src} controls preload="metadata" playsinline />;
    case 'audio':
      // biome-ignore lint/a11y/useMediaCaption: 同上
      return <audio class="viewed" src={src} controls preload="metadata" />;
    case 'pdf':
      return (
        <p>
          <a class="button" href={pdfPath(file.id)} target="_blank" rel="noopener">
            PDF を開く
          </a>
        </p>
      );
    case 'markdown':
      // 文字のまま置き、画面のスクリプトが会話の本文と同じ方法で無害化して整形する
      return (
        <div class="md-source" data-markdown>
          {content?.text}
        </div>
      );
    case 'text':
      return <pre data-code={view.language}>{content?.text}</pre>;
    case 'table':
      return <Table {...parseTable(content?.text ?? '', view.delimiter)} />;
    case 'html':
      return null;
  }
};

export const FileViewPage = ({
  shell,
  file,
  view,
  content,
}: {
  shell: Shell;
  file: StoredFile;
  /** 見せられない種類は null */
  view: ViewKind | null;
  /** 中身を読む種類で、上限より大きいものは null */
  content: FileText | null | 'too-large';
}) => {
  const framed = view?.kind === 'html' && content !== 'too-large';
  return (
    <Page
      shell={shell}
      here={{ section: 'files' }}
      title={file.name}
      script={view?.kind === 'markdown' || view?.kind === 'text' ? 'view' : undefined}
      fill={framed}
      tools={
        <a class="button sm" href={filePath(file.id)} download={file.name}>
          ダウンロード
        </a>
      }
    >
      <p class={framed ? 'artifact-bar' : 'muted'}>
        <a href="/admin/files">← ファイルの一覧</a>
        <span class="muted"> {formatSize(file.size)}</span>
        {content !== 'too-large' && content?.lossy && (
          <span class="bad"> UTF-8 として読めない箇所は、置き換えて表示しています。</span>
        )}
      </p>
      {view === null ? (
        <p>この種類のファイルは、画面では表示できません。ダウンロードしてください。</p>
      ) : content === 'too-large' ? (
        <p>{formatSize(VIEW_LIMIT)} を超えるため、画面では表示しません。ダウンロードしてください。</p>
      ) : view.kind === 'html' ? (
        <div class="artifact">
          {/* `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない */}
          <iframe sandbox="allow-scripts" src={framePath(file.id)} title="HTML の表示（隔離した枠）" />
        </div>
      ) : (
        <Content file={file} view={view} content={content} />
      )}
    </Page>
  );
};
