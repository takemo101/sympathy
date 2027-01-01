// ACP を話さない相手を起こすときの形：訳し役と、起こすときに足すもの（今は pi.ts だけが作る）。

import type { Fields } from '../../../shared/json.ts';

/** 訳した結果：相手へ書く行と、こちら（ACP）へ届けるもの */
export interface Translated {
  readonly toAgent: readonly Fields[];
  readonly toClient: readonly Fields[];
}

export interface Dialect {
  outgoing(message: Fields): Translated;
  incoming(record: Fields): Translated;
}

/** `session/new` の mcpServers と同じもの（拡張が、これで `sympathy mcp` を起こす） */
export interface McpServer {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: readonly { readonly name: string; readonly value: string }[];
}

/** ACP を話さない相手を起こすときに足すもの */
export interface Bridge {
  readonly args: readonly string[];
  readonly env: Record<string, string>;
  /** エージェントが読めるが書けない場所（読ませる拡張の置き場） */
  readonly readable: readonly string[];
  readonly dialect: Dialect;
}
