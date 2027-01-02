// 秘密らしいファイルの名前の規則：確認への答え・OS の制限・添付・Claude の設定が、同じものを使う。

/** 秘密らしいファイルの名前（`*` は名前の中の任意の文字。大文字小文字は区別しない）。OS の制限・Claude の設定も同じもの */
export const SECRET_GLOBS: readonly string[] = [
  '.env*',
  '*.env',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  'id_rsa*',
  'id_dsa*',
  'id_ecdsa*',
  'id_ed25519*',
  'credentials*',
  '.credentials*',
  'secret.*',
  'secrets.*',
  '.npmrc',
  '.netrc',
  '.pypirc',
];
/** 中のファイルがすべて秘密らしいフォルダ */
export const SECRET_DIR_NAMES: readonly string[] = ['.ssh', '.aws', '.gnupg'];

/** 上の書き方を正規表現の型にする。`*` が当たる文字は、当て先で違う（名前だけか、パスの中か） */
export const globPattern = (glob: string, star: string): string => glob.replace(/\./g, '\\.').replace(/\*/g, star);

const SECRET_NAME = new RegExp(`^(?:${SECRET_GLOBS.map((g) => globPattern(g, '.*')).join('|')})$`, 'i');

/** 名前と、途中のフォルダ名だけを見る */
export function isSecretPath(file: string): boolean {
  const parts = file.split('/');
  return (
    SECRET_NAME.test(parts[parts.length - 1] ?? '') || parts.some((p) => SECRET_DIR_NAMES.includes(p.toLowerCase()))
  );
}
