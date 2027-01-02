// 発言の添付の表示（会話とメッセージの詳細）
import { previewKind } from '../files.ts';
import { formatSize } from '../format.ts';
import type { ShownFile } from '../hub-types.ts';
import { FileLink, ViewLink } from './file-link.tsx';
import { Icon } from './icons.tsx';
import { filePath } from '../paths.ts';

const Preview = ({ file }: { file: ShownFile }) => {
  const kind = previewKind(file.type);
  if (kind === 'image') {
    return (
      <ViewLink id={file.id} name={file.name}>
        <img src={filePath(file.id)} alt={file.name} loading="lazy" />
      </ViewLink>
    );
  }
  if (kind === 'video') {
    // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
    return <video src={filePath(file.id)} controls preload="metadata" playsinline />;
  }
  // biome-ignore lint/a11y/useMediaCaption: 同上
  if (kind === 'audio') return <audio src={filePath(file.id)} controls preload="metadata" />;
  return null;
};

/** 名前・版・大きさを 1 つにまとめた札。入力欄の添付と同じ見た目で、押すと開く（見られないものは保存） */
const Chip = ({ file }: { file: ShownFile }) => {
  const shared = file.version !== undefined;
  const label = (
    <>
      {shared ? <i aria-hidden="true">#</i> : <Icon name="clip" />}
      <span>{file.name}</span>
      <small>
        {shared && `版 ${file.version}・`}
        {file.deleted ? '削除済み' : formatSize(file.size)}
      </small>
    </>
  );
  const kind = shared ? 'chip ref' : 'chip';
  return file.deleted ? (
    <span class={`${kind} gone`}>{label}</span>
  ) : (
    <FileLink id={file.id} name={file.name} size={file.size} class={kind}>
      {label}
    </FileLink>
  );
};

/** 発言の添付。`preview` は、画像・映像・音声を読み込める画面（会話）だけ */
export const Attachments = ({ files, preview }: { files: readonly ShownFile[]; preview: boolean }) => {
  const shows = (file: ShownFile) => preview && !file.deleted && previewKind(file.type) !== null;
  const media = files.filter(shows);
  const others = files.filter((file) => !shows(file));
  return (
    <>
      {/* 見えるものは大きさが違うので、札だけの行と分ける */}
      {media.length > 0 && (
        <ul class="files media">
          {media.map((file) => (
            <li>
              <Preview file={file} />
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul class="files">
          {others.map((file) => (
            <li>
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
};
