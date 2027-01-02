// 送り主の印。色は `seed`（同じ宛先はいつも同じ色）、字は `name` の頭文字
import { cn } from '@/lib/utils';

const HUES = ['bg-(--av0)', 'bg-(--av1)', 'bg-(--av2)', 'bg-(--av3)', 'bg-(--av4)', 'bg-(--av5)'];

const hue = (address: string): string => HUES[[...address].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6] as string;

/** 宛先（`端末/プロジェクト`）の、短い呼び名 */
export const projectOf = (address: string): string => address.slice(address.indexOf('/') + 1);

export const Avatar = ({ seed, name, className }: { seed: string; name: string; className?: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      'grid size-8 place-items-center rounded-full text-sm font-bold text-background',
      hue(seed),
      className,
    )}
  >
    {name.charAt(0).toUpperCase()}
  </span>
);
