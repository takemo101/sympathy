// エージェントの起こし方を組み立てる：実行ファイル・OS の制限の規則・渡す環境変数。

import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Access } from '../../../shared/protocol.ts';
import type { AcpLaunch } from './connection.ts';
import type { McpServer } from './dialect.ts';
import { locateAgent, searchDirs } from './locate.ts';
import { type AgentProfile, CLAUDE_TOKEN_ENV } from './profiles.ts';
import { sandboxed } from './sandbox.ts';

/** 動かせなかった理由（本文もパスも含めない。状態としてハブに出る） */
export class AgentProblem extends Error {}

export interface LaunchSpec {
  readonly profile: AgentProfile;
  /** プロジェクトの登録名 */
  readonly project: string;
  /** プロジェクトの実パス */
  readonly root: string;
  readonly access: Access;
  /** SYMPATHY_HOME の実パス */
  readonly privateDir: string;
  /** このプロジェクトの受け取ったファイルの置き場（読めるが書けない） */
  readonly inbox: string;
  readonly mcp: McpServer;
  /** 続きから始める会話の ID */
  readonly previous: string | null;
  /** claude に渡す長期トークン（claude 以外には渡さない） */
  readonly claudeToken: string | null;
}

/** 起こせないときは AgentProblem */
export function prepareLaunch(spec: LaunchSpec): AcpLaunch {
  const { profile, root } = spec;
  const located = locateAgent(profile, searchDirs());
  if (!located.ok) throw new AgentProblem(located.why);
  const bridge = profile.bridge === null ? null : profile.bridge(spec.privateDir, spec.previous, spec.mcp);
  const relocated = profile.relocateEnv === null ? null : join(spec.privateDir, 'db', profile.id, spec.project);
  if (relocated !== null) mkdirSync(relocated, { recursive: true, mode: 0o700 });
  const restrictions = {
    root,
    access: spec.access,
    userHome: homedir(),
    privateDir: spec.privateDir,
    readable: bridge === null ? [spec.inbox] : [spec.inbox, ...bridge.readable],
    writable: relocated === null ? [] : [relocated],
    stateDirs: profile.sessionDir === null ? profile.stateDirs : [...profile.stateDirs, profile.sessionDir(root)],
    stateFiles: profile.stateFiles,
    statePrefixes: profile.statePrefixes,
  };
  const env: Record<string, string> = {};
  for (const name of Object.keys(process.env)) {
    const value = process.env[name];
    // Claude Code の中から起こした常駐でも、入れ子とみなされないように
    if (value === undefined || name === 'CLAUDECODE') continue;
    // claude の認証は、ほかのエージェントに渡さない
    if (name === CLAUDE_TOKEN_ENV && profile.id !== 'claude') continue;
    env[name] = value;
  }
  for (const name of Object.keys(located.env)) env[name] = located.env[name] ?? '';
  if (bridge !== null) for (const name of Object.keys(bridge.env)) env[name] = bridge.env[name] ?? '';
  if (profile.id === 'claude' && spec.claudeToken !== null) env[CLAUDE_TOKEN_ENV] = spec.claudeToken;
  if (profile.relocateEnv !== null && relocated !== null) env[profile.relocateEnv] = relocated;
  env.PWD = root;

  const argv = [located.file, ...profile.args, ...(bridge === null ? [] : bridge.args)];
  const { command, args } = sandboxed(restrictions, argv, [spec.mcp.command, ...spec.mcp.args]);
  return { command, args, cwd: root, env, dialect: bridge === null ? null : bridge.dialect };
}
