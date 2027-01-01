// CLI（F6・F10）の振り分け。失敗は Error を投げる（ここで標準エラーに出して終了コード 1）。

import { access } from './cli-access.ts';
import { admin } from './cli-admin.ts';
import { artifact } from './cli-artifact.ts';
import { hubRequest } from './cli-client.ts';
import { accessToken, add, claudeToken, list, login, plist, remove } from './cli-config.ts';
import { deploy } from './cli-deploy.ts';
import { inbox } from './cli-inbox.ts';
import { peers, send, showLog, status } from './cli-message.ts';
import { shared } from './cli-shared.ts';
import { USAGE } from './cli-usage.ts';
import { session, workspace, workspaces } from './cli-workspace.ts';
import { VERSION } from './files.ts';
import { messageOf } from './json.ts';

export async function runCli(command: string, args: readonly string[]): Promise<void> {
  try {
    if (command === '--version' || command === '-v') console.log(`sympathy ${VERSION}`);
    else if (command === 'login') await login(args);
    else if (command === 'add') await add(args);
    else if (command === 'remove') await remove(args);
    else if (command === 'list') list(args);
    else if (command === 'status') await status(args);
    else if (command === 'peers') await peers(args);
    else if (command === 'send') await send(args);
    else if (command === 'inbox') await inbox(args);
    else if (command === 'workspaces') await workspaces(args);
    else if (command === 'workspace') await workspace(args, hubRequest, '/v1/workspaces');
    else if (command === 'session') await session(args, hubRequest, '/v1/workspaces');
    else if (command === 'admin') await admin(args);
    else if (command === 'artifact') await artifact(args);
    else if (command === 'shared') await shared(args);
    else if (command === 'log') showLog(args);
    else if (command === 'access-token') await accessToken(args);
    else if (command === 'claude-token') await claudeToken(args);
    else if (command === 'deploy') await deploy(args);
    else if (command === 'access') await access(args);
    else if (command === 'service' && args[0] === 'plist') plist(args.slice(1));
    else throw new Error(USAGE);
  } catch (e) {
    console.error(messageOf(e));
    process.exitCode = 1;
  }
}
