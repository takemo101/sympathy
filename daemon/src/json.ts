// 外から来た JSON（ACP・ソケット・ファイル）を、境界で 1 欄ずつ読むための小さな道具。

export type Fields = Readonly<Record<string, unknown>>;

export const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

export const field = (v: unknown, key: string): unknown => (isFields(v) ? v[key] : undefined);

export const textField = (v: unknown, key: string): string => {
  const value = field(v, key);
  return typeof value === 'string' ? value : '';
};

export const listField = (v: unknown, key: string): readonly unknown[] => {
  const value = field(v, key);
  return Array.isArray(value) ? (value as readonly unknown[]) : [];
};

/** JSON でなければ undefined */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
