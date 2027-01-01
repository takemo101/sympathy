// 画面のログインの試行の制限
import type { LoginResult } from './store-types.ts';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILURES = 5;

/** 判定と失敗の記録を 1 回で行う（並行した試行で上限を超えさせない） */
export function loginAttempt(sql: SqlStorage, ip: string, valid: boolean, now: number): LoginResult {
  sql.exec('DELETE FROM login_failures WHERE at <= ?', now - LOGIN_WINDOW_MS);
  const { n } = sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM login_failures WHERE ip = ?', ip).one();
  if (n >= LOGIN_FAILURES) return 'blocked';
  if (valid) return 'ok';
  sql.exec('INSERT INTO login_failures (ip, at) VALUES (?, ?)', ip, now);
  return 'denied';
}
