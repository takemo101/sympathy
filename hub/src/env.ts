import type { Hub } from './hub.ts';

export interface Env {
  readonly HUB: DurableObjectNamespace<Hub>;
  /** 添えたファイルの実体（F13） */
  readonly FILES: R2Bucket;
  /** 管理画面のログイン。未設定なら管理画面は使えない */
  readonly ADMIN_TOKEN?: string;
  /** 両方を設定すると、`/v1` は Cloudflare Access を通った要求だけを受ける（F18） */
  readonly ACCESS_TEAM_DOMAIN?: string;
  readonly ACCESS_AUD?: string;
  /** 画面を Access のログインで使うときの、そのアプリの AUD と、管理者のメールアドレス（F20） */
  readonly ACCESS_USER_AUD?: string;
  readonly ADMIN_EMAIL?: string;
}

/** ハブの状態は 1 か所に集める */
export const hubOf = (env: Env) => env.HUB.getByName('hub');
