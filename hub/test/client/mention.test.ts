import { describe, expect, it } from 'vitest';
import { mentionsIn } from '../../../shared/mention.ts';
import { typingMention } from '../../src/client/mention.ts';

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
