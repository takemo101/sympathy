// ログイン時の自動起動。macOS は launchd、Linux は systemd のユーザーサービス（ADR-0035）。

import { launchd } from './launchd.ts';
import { systemd } from './systemd.ts';

export interface Registration {
  /** 起こすコマンドの先頭（バイナリ） */
  readonly program: string;
  /** 常駐が使う SYMPATHY_HOME */
  readonly home: string;
  /** 常駐が使う PATH（書かれていなければ null） */
  readonly searchPath: string | null;
}

export interface Autostart {
  /** 登録の内容を書くファイル */
  path(): string;
  /** いまのコマンドと環境で常駐を起こす、登録の内容 */
  text(): string;
  /** 登録した内容。無ければ null */
  registration(): Registration | null;
  /** 読み込まれていれば、動いているプロセス（止まっていれば null） */
  loaded(): Promise<{ readonly pid: number | null } | null>;
  write(): void;
  /** 読み込んで起こす */
  start(): Promise<void>;
  /** 止めて、読み込みを解く */
  stop(): Promise<void>;
  /** 読み込まれているものを起こし直す */
  restart(): Promise<void>;
  remove(): Promise<void>;
  /** 登録だけでは足りないことの案内。無ければ null */
  caveat(): Promise<string | null>;
}

export const autostart: Autostart = process.platform === 'darwin' ? launchd : systemd;
