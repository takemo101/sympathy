// 発言に添えたファイル（画像・映像・音声はその場で、ほかは札）
import { Paperclip } from 'lucide-react';
import { FileLink } from '@/components/viewer';
import { cn } from '@/lib/utils';
import { previewKind } from '../../files.ts';
import { formatSize } from '../../format.ts';
import type { ShownFile } from '../../hub-types.ts';
import { filePath } from '../../paths.ts';

const MEDIA = 'block max-h-72 max-w-full min-h-16 min-w-24 rounded-lg border bg-muted object-contain';

function Preview({ file }: { file: ShownFile }) {
  const kind = previewKind(file.type);
  const src = filePath(file.id);
  if (kind === 'image') {
    return (
      <FileLink file={file}>
        <img className={MEDIA} src={src} alt={file.name} loading="lazy" />
      </FileLink>
    );
  }
  if (kind === 'video') {
    // biome-ignore lint/a11y/useMediaCaption: 端末や持ち主が送ったファイルに、字幕はない
    return <video className={cn(MEDIA, 'w-96')} src={src} controls preload="metadata" playsInline />;
  }
  // biome-ignore lint/a11y/useMediaCaption: 同上
  if (kind === 'audio') return <audio className="w-80 max-w-full" src={src} controls preload="metadata" />;
  return null;
}

/** 名前・版・大きさを 1 つにまとめた札。入力欄の添付と同じ見た目で、押すと開く（見られないものは保存） */
function Chip({ file }: { file: ShownFile }) {
  const shared = file.version !== undefined;
  const label = (
    <>
      {shared ? (
        <i aria-hidden="true" className="font-bold text-primary not-italic">
          #
        </i>
      ) : (
        <Paperclip aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="[overflow-wrap:anywhere]">{file.name}</span>
      <small className="whitespace-nowrap text-muted-foreground">
        {shared && `版 ${file.version}・`}
        {file.deleted ? '削除済み' : formatSize(file.size)}
      </small>
    </>
  );
  const style = cn(
    'inline-flex max-w-full items-center gap-2 rounded-full border bg-background px-3 py-1',
    shared && 'border-primary bg-accent',
  );
  return file.deleted ? (
    <span className={cn(style, 'border-dashed text-muted-foreground')}>{label}</span>
  ) : (
    <FileLink file={file} className={cn(style, 'hover:border-primary hover:underline')}>
      {label}
    </FileLink>
  );
}

export function Attachments({
  files,
  mine,
  preview = true,
}: {
  files: readonly ShownFile[];
  mine?: boolean;
  /** false なら、画像・映像・音声も札だけにする（メッセージの詳細） */
  preview?: boolean;
}) {
  const shows = (file: ShownFile) => preview && !file.deleted && previewKind(file.type) !== null;
  const media = files.filter(shows);
  const others = files.filter((file) => !shows(file));
  const list = cn('mt-2 flex flex-wrap text-sm', mine && 'justify-end');
  return (
    <>
      {/* 見えるものは大きさが違うので、札だけの行と分ける */}
      {media.length > 0 && (
        <ul className={cn(list, 'gap-3')}>
          {media.map((file) => (
            <li
              key={file.id}
              className={cn('flex max-w-96 min-w-0 flex-col gap-1', mine ? 'items-end' : 'items-start')}
            >
              <Preview file={file} />
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className={cn(list, 'gap-2')}>
          {others.map((file) => (
            <li key={file.id} className="max-w-96 min-w-0">
              <Chip file={file} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
