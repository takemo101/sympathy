// @vitest-environment jsdom
/** @jsxImportSource react */
// ファイルとアーティファクトのモーダル（F35）、中身の出し方、発言の添付の札
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileViewData } from '../../src/api/files.ts';
import { Attachments } from '../../src/app/components/attachments.tsx';
import { FileBody } from '../../src/app/components/file-body.tsx';
import { FileLink, useViewer, ViewerProvider } from '../../src/app/components/viewer.tsx';
import { VIEW_LIMIT } from '../../src/view-kind.ts';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<object>()),
  get: async (): Promise<FileViewData> => ({ id: 'f1', name: 'x', size: 1, content: { kind: 'unsupported' } }),
}));
vi.mock('@/components/artifact-app', () => ({ ArtifactApp: ({ id }: { id: string }) => <p>app:{id}</p> }));

afterEach(cleanup);

const OpenApp = () => {
  const { openArtifact } = useViewer();
  return (
    <button type="button" onClick={() => openArtifact({ id: 'a1', name: '売上表' })}>
      アプリを開く
    </button>
  );
};

const show = (name: string, size = 1) =>
  render(
    <MemoryRouter>
      <ViewerProvider>
        <FileLink file={{ id: 'f1', name, size }}>
          <span>{name}</span>
        </FileLink>
        <OpenApp />
      </ViewerProvider>
    </MemoryRouter>,
  );

/** 押して、ブラウザの移動が止まったか */
const click = (text: string, init: MouseEventInit = {}): boolean => !fireEvent.click(screen.getByText(text), init);

const linkNamed = (name: string) => screen.queryByRole('link', { name });

/** 外側を押す（モーダルは、開いた直後の分を数えない） */
const pressOutside = async () => {
  await new Promise((done) => setTimeout(done, 10));
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
};

describe('ファイルとアーティファクトのモーダル', () => {
  it('押すと移動せずに開き、閉じると中身ごと消える', async () => {
    show('台本.md');
    expect(click('台本.md')).toBe(true);
    expect(linkNamed('ダウンロード')?.getAttribute('href')).toBe('/admin/files/f1');
    expect(linkNamed('ダウンロード')?.getAttribute('download')).toBe('台本.md');
    expect(linkNamed('新しいタブで開く')).toBeNull();
    await screen.findByText(/画面では表示できません/);
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Esc と外側を押すと、ファイルは閉じる', async () => {
    show('a.txt');
    click('a.txt');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    click('a.txt');
    await pressOutside();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('新しいタブのボタンは、PDF のときだけ出し、PDF の表示を直に開く', () => {
    show('資料.PDF');
    click('資料.PDF');
    expect(linkNamed('新しいタブで開く')?.getAttribute('href')).toBe('/admin/files/f1/pdf');
  });

  it('修飾キーを押した場合は、ブラウザに任せて新しいタブで開く', () => {
    show('台本.md');
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      expect(click('台本.md', init)).toBe(false);
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    const link = screen.getByText('台本.md').closest('a');
    expect([link?.getAttribute('href'), link?.target]).toEqual(['/admin/files/f1/view', '_blank']);
  });

  it('見られないファイルと、大きすぎる文字のファイルは、保存のリンクにする', () => {
    for (const [name, size] of [
      ['a.zip', 1],
      ['a.txt', VIEW_LIMIT + 1],
    ] as const) {
      show(name, size);
      const link = screen.getByText(name).closest('a');
      expect([link?.getAttribute('href'), link?.getAttribute('download')]).toEqual(['/admin/files/f1', name]);
      cleanup();
    }
  });

  it('アーティファクトは「ページで開く」を出し、外側を押しても閉じない', async () => {
    show('a.txt');
    fireEvent.click(screen.getByText('アプリを開く'));
    expect(screen.getByText('app:a1')).toBeTruthy();
    expect(linkNamed('ページで開く')?.getAttribute('href')).toBe('/admin/artifacts/a1');
    expect(linkNamed('ダウンロード')).toBeNull();
    await pressOutside();
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });
});

describe('中身の出し方', () => {
  const HOSTILE = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const body = (content: FileViewData['content']) =>
    render(<FileBody file={{ id: 'f1', name: 'x', size: 1, content }} />).container;

  it('文字と表の中身は、要素にしない', () => {
    const contents: FileViewData['content'][] = [
      { kind: 'text', language: 'txt', text: HOSTILE, lossy: false },
      { kind: 'table', rows: [[HOSTILE], [HOSTILE]], truncated: false, lossy: false },
    ];
    for (const content of contents) {
      const box = body(content);
      expect(box.querySelector('script, img')).toBeNull();
      expect(box.textContent).toContain('<script>alert(1)</script>');
    }
  });

  it('HTML は、隔離した枠だけで出す', () => {
    const frame = body({ kind: 'html', lossy: true }).querySelector('iframe');
    expect([frame?.getAttribute('sandbox'), frame?.getAttribute('src')]).toEqual([
      'allow-scripts',
      '/admin/files/f1/frame',
    ]);
    expect(screen.getByText(/UTF-8 として読めない箇所/)).toBeTruthy();
  });
});

describe('発言の添付', () => {
  it('画像はその場に出し、消えたファイルは「削除済み」とだけ出す', () => {
    const { container } = render(
      <Attachments
        files={[
          { id: 'i', name: 'a.png', size: 1, type: 'image/png', deleted: false },
          { id: 'g', name: 'gone.png', size: 1, type: 'image/png', deleted: true },
        ]}
      />,
    );
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['/admin/files/i']);
    expect(screen.getByText('削除済み')).toBeTruthy();
    expect(container.querySelector('a[href*="/g"]')).toBeNull();
  });
});
