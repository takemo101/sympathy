// 端末のキーの入れ替え：次のキーを作ってハブにハッシュを送り、つなぎ直して使えたら置き換える。

import { createHash, randomBytes } from 'node:crypto';
import type { ClientFrame } from '../../shared/protocol.ts';
import { type Config, loadConfig, saveConfig } from './config.ts';

/** キーの入れ替えの間隔は日で数え、1 日に 1 回は確かめる */
const DAY_MS = 24 * 60 * 60 * 1000;

type Keys = Pick<Config, 'key' | 'nextKey' | 'keyAt'>;

export interface KeyRotation {
  /** つなぐたびに、試すキーを返す */
  offerKey(): string;
  /** 新しい接続を始める（試した回数を数え直す） */
  reconnecting(): void;
  /** いま試したキーで welcome が来た */
  accepted(): void;
  /** ハブの決めた間隔（日。0 は自動で入れ替えない）で、確かめ続ける */
  schedule(days: number): void;
}

export interface KeyRotationDeps {
  readonly home: string;
  readonly config: () => Config;
  /** 保存したキーを、いまの設定に反映する */
  readonly adopt: (keys: Keys) => void;
  readonly connected: () => boolean;
  readonly sendHub: (frame: ClientFrame) => boolean;
}

export function createKeyRotation({ home, config, adopt, connected, sendHub }: KeyRotationDeps): KeyRotation {
  /** テストは 1 日を短くする */
  const dayMs = Number(process.env.SYMPATHY_DAY_MS) || DAY_MS;
  /** 持ち主がハブで決めた、キーを入れ替える間隔（ミリ秒。0 は自動で入れ替えない） */
  let rotateMs = 0;
  /** 入れ替えの途中で、何回つなごうとしたか。いま試しているキー */
  let attempts = 0;
  let offered = '';
  let rotateTimer: NodeJS.Timeout | undefined;

  const saveKeys = (keys: Keys): void => {
    // 読み直してから書く（CLI の登録を消さない）
    const next: Config = { ...loadConfig(home), ...keys };
    saveConfig(home, next);
    adopt(keys);
  };

  /** 古くなったキーを入れ替える。新しいキーは、この端末で作り、ハブにはハッシュだけを送る */
  const rotate = (): void => {
    const { key, nextKey, keyAt } = config();
    if (!connected() || key === null) return;
    if (nextKey === null) {
      if (keyAt === null) {
        saveKeys({ key, nextKey: null, keyAt: Date.now() });
        return;
      }
      if (rotateMs === 0 || Date.now() - keyAt < rotateMs) return;
      saveKeys({ key, nextKey: randomBytes(32).toString('base64url'), keyAt });
    }
    const next = config().nextKey;
    if (next !== null) sendHub({ type: 'rotate', hash: createHash('sha256').update(next).digest('hex') });
  };

  return {
    offerKey() {
      // 次のキーを先に試す。ハブに届いていなければ断られるので、次は今のキーで届け直す
      const { key, nextKey } = config();
      offered = nextKey !== null && attempts++ % 2 === 0 ? nextKey : (key ?? '');
      return offered;
    },
    reconnecting() {
      attempts = 0;
    },
    accepted() {
      const { nextKey } = config();
      if (nextKey !== null && offered === nextKey) {
        saveKeys({ key: nextKey, nextKey: null, keyAt: Date.now() });
        console.log('端末のキーを入れ替えました');
      }
      attempts = 0;
    },
    schedule(days) {
      rotateMs = days * dayMs;
      rotate();
      clearInterval(rotateTimer);
      rotateTimer = setInterval(rotate, rotateMs === 0 ? dayMs : Math.min(rotateMs, dayMs));
    },
  };
}
