// 発言に添えたファイル（画像・映像・音声はその場で、ほかは札）
import type { ShownFile } from '../../hub-types.ts';

export function Attachments({ files }: { files: readonly ShownFile[]; mine?: boolean }) {
  return (
    <ul>
      {files.map((file) => (
        <li key={file.id}>{file.name}</li>
      ))}
    </ul>
  );
}
