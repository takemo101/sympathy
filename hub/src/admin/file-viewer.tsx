// ファイルを 1 つ見る画面（F35）。中身は非信頼：文字はエスケープして出し、HTML は隔離した枠だけで動かす
import { type ParsedTable, parseTable } from '../csv.ts';
import type { StoredFile } from '../files.ts';
import { formatSize } from '../format.ts';
import { VIEW_LIMIT, type ViewKind } from '../view-kind.ts';
import { Document, Page, type Shell } from './layout.tsx';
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

const Content = ({
  file,
  view,
  content,
  embedded,
}: {
  file: StoredFile;
  view: ViewKind;
  content: FileText | null;
  embedded: boolean;
}) => {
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
      // モーダルの中では、そのまま並べる。画面では、ブラウザの PDF の表示を新しいタブで開く
      return embedded ? (
        <iframe class="viewed-frame" src={pdfPath(file.id)} title={file.name} />
      ) : (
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

interface Shown {
  readonly file: StoredFile;
  /** 見せられない種類は null */
  readonly view: ViewKind | null;
  /** 中身を読む種類で、上限より大きいものは null */
  readonly content: FileText | null | 'too-large';
}

/** 画面の高さいっぱいの枠で見せる種類 */
const fills = ({ view, content }: Shown, embedded: boolean): boolean =>
  (view?.kind === 'html' && content !== 'too-large') || (embedded && view?.kind === 'pdf');

const scriptOf = (view: ViewKind | null): string | undefined =>
  view?.kind === 'markdown' || view?.kind === 'text' ? 'view' : undefined;

const Body = ({ file, view, content, embedded }: Shown & { embedded: boolean }) =>
  view === null ? (
    <p>この種類のファイルは、画面では表示できません。ダウンロードしてください。</p>
  ) : content === 'too-large' ? (
    <p>{formatSize(VIEW_LIMIT)} を超えるため、画面では表示しません。ダウンロードしてください。</p>
  ) : view.kind === 'html' ? (
    <div class="artifact">
      {/* `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない */}
      <iframe sandbox="allow-scripts" src={framePath(file.id)} title="HTML の表示（隔離した枠）" />
    </div>
  ) : (
    <Content file={file} view={view} content={content} embedded={embedded} />
  );

const Lossy = ({ content }: { content: Shown['content'] }) =>
  content !== 'too-large' && content?.lossy ? (
    <span class="bad"> UTF-8 として読めない箇所は、置き換えて表示しています。</span>
  ) : null;

export const FileViewPage = ({ shell, ...shown }: Shown & { shell: Shell }) => {
  const { file, view, content } = shown;
  const framed = fills(shown, false);
  return (
    <Page
      shell={shell}
      here={{ section: 'files' }}
      title={file.name}
      script={scriptOf(view)}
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
        <Lossy content={content} />
      </p>
      <Body {...shown} embedded={false} />
    </Page>
  );
};

/** モーダルの中の文書。名前や保存のボタンは、開いた側のモーダルが持つ */
export const FileEmbed = ({ nonce, ...shown }: Shown & { nonce: string }) => (
  <Document nonce={nonce} title={shown.file.name} script={scriptOf(shown.view)}>
    <div class={fills(shown, true) ? 'embed fill' : 'embed page'}>
      <Lossy content={shown.content} />
      <Body {...shown} embedded />
    </div>
  </Document>
);
