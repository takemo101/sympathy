// CLI の引数の読み取り（CLI と `sympathy admin` で同じ形にする）。

import { USAGE } from './cli-usage.ts';

interface Options {
  readonly positional: string[];
  readonly values: Map<string, string>;
}

/** valued は値を取る指定、flags は取らない指定。`--` のあとは、指定とみなさない */
export function parseArgs(args: readonly string[], valued: readonly string[], flags: readonly string[]): Options {
  const positional: string[] = [];
  const values = new Map<string, string>();
  let literal = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (literal || arg === '-' || !arg.startsWith('-')) positional.push(arg);
    else if (arg === '--') literal = true;
    else if (flags.includes(arg)) values.set(arg, '');
    else if (valued.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${arg} には値が要ります`);
      values.set(arg, value);
      i += 1;
    } else throw new Error(`知らない指定です：${arg}\n${USAGE}`);
  }
  return { positional, values };
}

export function only(options: Options, count: number): string[] {
  if (options.positional.length !== count) throw new Error(USAGE);
  return options.positional;
}

/** 何度でも指定できる値を抜き出して、残りを返す */
export function takeAll(args: readonly string[], option: string): { values: string[]; rest: string[] } {
  const values: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg !== option) {
      rest.push(arg);
      continue;
    }
    const value = args[i + 1];
    if (value === undefined) throw new Error(`${option} には値が要ります`);
    values.push(value);
    i += 1;
  }
  return { values, rest };
}

export function onOff(value: string, option: string): boolean {
  if (value !== 'on' && value !== 'off') throw new Error(`${option} は on か off にしてください`);
  return value === 'on';
}
