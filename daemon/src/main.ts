// `sympathy` の入口。`mcp` は制限の中で動くので、config.json を読む道に入れない。
// `mcp --user` は手元の対話エージェント向けで、CLI と同じ権限（制限の中では config.json が読めず、使えない）。

import { runCli } from './cli.ts';
import { runDaemon } from './daemon.ts';
import { messageOf } from './json.ts';
import { runMcp } from './mcp.ts';
import { runUserMcp } from './mcp-user.ts';

// Node では [node, main.ts, …]、scriptc のバイナリでは ["scriptc", 起こした名前, …]
const command = process.argv[2] ?? '';
const args = process.argv.slice(3);

if (command === 'mcp' && args[0] === '--user') runUserMcp();
else if (command === 'mcp') runMcp();
else if (command === 'daemon') {
  runDaemon().catch((e: unknown) => {
    console.error(messageOf(e));
    process.exit(1);
  });
} else void runCli(command, args);
