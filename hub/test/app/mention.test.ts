import { describe, expect, it } from 'vitest';
import { mentionsIn } from '../../../shared/mention.ts';
import { typingMention, typingShared } from '../../src/app/components/chat/mention.ts';

describe('本文のメンション', () => {
  it('日本語の直前・直後でも宛先にし、メールアドレスやコードの中は数えない', () => {
    expect([...mentionsIn('まず@mac-mini/videoさんと @studio/game_2、次に')]).toEqual([
      'mac-mini/video',
      'studio/game_2',
    ]);
    expect([...mentionsIn('a@b/c `@x/y` \n```\n@p/q\n```\n@m/n/o')]).toEqual([]);
    // 引用した行の名前は、話しかけていない
    expect([...mentionsIn('> @q/r に頼んだ\n  >@s/t\n本文')]).toEqual([]);
    // 似た名前を取り違えない
    expect([...mentionsIn('@mac/web2')]).toEqual(['mac/web2']);
  });

  it('打ちかけは、カーソルの直前だけを見る', () => {
    expect(typingMention('見て @Mac', 7)).toEqual({ start: 3, query: 'mac' });
    expect(typingMention('@', 1)).toEqual({ start: 0, query: '' });
    expect(typingMention('@mac/web 続き', 11)).toBeNull();
    expect(typingMention('me@example', 10)).toBeNull();
  });
});

describe('打ちかけの共有ファイル名', () => {
  const names = ['a.md', 'data.md', 'C# 控え.txt', '議事録 1月.md'];
  const typing = (text: string) => typingShared(text, text.length, names);

  it('空白や # を含む名前も、打った所から当てる', () => {
    expect(typing('見て#議事録 1')).toEqual({ start: 2, query: '議事録 1', found: ['議事録 1月.md'] });
    expect(typing('#c# 控')).toEqual({ start: 0, query: 'c# 控', found: ['C# 控え.txt'] });
    // 手前の指定は打ち終えていて、後ろの # だけが打ちかけ
    expect(typing('#a.md と #dat')?.start).toBe(8);
  });

  it('見出し・打ち終えた名前・前の行の # には候補を出さない', () => {
    expect(typing('# 見出し')).toBeNull();
    expect(typing('## ')).toBeNull();
    expect(typing('#a.md ')).toBeNull();
    expect(typing('#a.md\n続き')).toBeNull();
  });
});
