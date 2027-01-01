// 本文の `#<名前>`（F31）の数え方
import { describe, expect, it } from 'vitest';
import { sharedRefsIn, withoutSharedRef } from '../../../shared/mention.ts';

const names = ['spec.md', 'spec.md.bak', '議事録 1月.md', 'a.txt'];

describe('本文の共有ファイルの指定', () => {
  it('日本語の直前・直後、文末の句点でも指し、長い名前を優先する', () => {
    expect(sharedRefsIn('直して#spec.mdを確認。#議事録 1月.md と #a.txt.', names)).toEqual([
      'spec.md',
      '議事録 1月.md',
      'a.txt',
    ]);
    expect(sharedRefsIn('#spec.md.bak を見て', names)).toEqual(['spec.md.bak']);
  });

  it('指定を外すと、その名前だけが消え、似た名前とコードの中は残る', () => {
    expect(withoutSharedRef('#spec.md と #spec.md.bak を見て `#spec.md` #spec.md', names, 'spec.md')).toBe(
      'と #spec.md.bak を見て `#spec.md` ',
    );
  });

  it('別の名前の一部、見出し、コードと引用の中は数えない', () => {
    expect(sharedRefsIn('#spec.mdx # spec.md #123 `#spec.md`\n```\n#a.txt\n```\n> #spec.md', names)).toEqual([]);
  });
});
