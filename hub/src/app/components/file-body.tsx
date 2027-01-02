// ファイルの中身の表示（F35）。中身は非信頼：文字はそのまま出し、HTML は隔離した枠だけで動かす
import { CodeView } from '@/components/code-view';
import { Markdown } from '@/components/markdown';
import type { FileContent, FileViewData } from '../../api/files.ts';
import { formatSize } from '../../format.ts';
import { filePath, framePath, pdfPath } from '../../paths.ts';
import { VIEW_LIMIT } from '../../view-kind.ts';

/** 高さいっぱいの枠で見せる種類 */
export const fillsViewer = ({ kind }: FileContent): boolean => kind === 'html' || kind === 'pdf';

export function FileBody({ file }: { file: FileViewData }) {
  const { content } = file;
  return (
    <>
      {'lossy' in content && content.lossy && (
        <p className="mb-2 text-sm text-destructive">UTF-8 として読めない箇所は、置き換えて表示しています。</p>
      )}
      <Content file={file} />
    </>
  );
}

function Content({ file: { id, name, content } }: { file: FileViewData }) {
  const src = filePath(id);
  const media = 'block max-h-[75vh] max-w-full rounded-lg border object-contain';
  switch (content.kind) {
    case 'unsupported':
      return <p>この種類のファイルは、画面では表示できません。ダウンロードしてください。</p>;
    case 'too-large':
      return <p>{formatSize(VIEW_LIMIT)} を超えるため、画面では表示しません。ダウンロードしてください。</p>;
    case 'image':
      return <img className={media} src={src} alt={name} />;
    case 'video':
      // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
      return <video className={media} src={src} controls preload="metadata" playsInline />;
    case 'audio':
      // biome-ignore lint/a11y/useMediaCaption: 同上
      return <audio className="block max-w-full" src={src} controls preload="metadata" />;
    case 'pdf':
      return <iframe className="min-h-0 w-full flex-1 border-0" src={pdfPath(id)} title={name} />;
    case 'html':
      // `allow-same-origin` を付けない：画面の DOM・Cookie に触れられない
      return (
        <iframe
          className="min-h-0 w-full flex-1 border-0 bg-white"
          sandbox="allow-scripts"
          src={framePath(id)}
          title="HTML の表示（隔離した枠）"
        />
      );
    case 'markdown':
      // 発言ではないので、HTML のフェンスは枠にせず、コードとして出る
      return <Markdown text={content.text} />;
    case 'text':
      return <CodeView source={content.text} language={content.language} className="[&>.codeview]:max-h-none" />;
    case 'table':
      return <Table rows={content.rows} truncated={content.truncated} />;
  }
}

function Table({ rows, truncated }: { rows: string[][]; truncated: boolean }) {
  const [head, ...body] = rows;
  if (head === undefined) return <p className="text-sm text-muted-foreground">中身がありません。</p>;
  const cell = 'border px-2 py-1 text-left align-top whitespace-pre-wrap';
  return (
    <div className="overflow-x-auto">
      {truncated && (
        <p className="mb-2 text-sm text-muted-foreground">
          大きな表なので、途中まで表示しています。全部はダウンロードして見てください。
        </p>
      )}
      <table className="border-collapse text-sm">
        <thead>
          <tr>
            {head.map((value, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 並びは変わらない
              <th key={i} className={`${cell} bg-muted`}>
                {value}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 並びは変わらない
            <tr key={i}>
              {row.map((value, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 並びは変わらない
                <td key={j} className={cell}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
