// `sympathy` の入口。`mcp` は制限の中で動くので、config.json を読む道に入れない。

import { runCli } from './cli.ts';
import { runDaemon } from './daemon.ts';
import { messageOf } from './json.ts';
import { runMcp } from './mcp.ts';

// Node では [node, main.ts, …]、scriptc のバイナリでは ["scriptc", 起こした名前, …]
const command = process.argv[2] ?? '';
const args = process.argv.slice(3);

if (command === 'mcp') runMcp();
else if (command === 'daemon') {
  runDaemon().catch((e: unknown) => {
    console.error(messageOf(e));
    process.exit(1);
  });
} else void runCli(command, args);
