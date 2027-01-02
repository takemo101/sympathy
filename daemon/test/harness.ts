// 一時の SYMPATHY_HOME・HOME・偽のエージェントで、機械 1 台ぶんの CLI と常駐を動かす（`makeWorld` は偽のハブ付き）。
// `SYMPATHY_TEST_BIN` を指すと、コンパイルしたバイナリを試す（指さなければ Node で src を動かす）。

import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type FakeHub, KEY, startFakeHub } from './fake-hub.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const binary = process.env.SYMPATHY_TEST_BIN;
const COMMAND: string[] = binary ? [resolve(binary)] : [process.execPath, join(here, '../src/main.ts')];

export interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface AgentEntry {
  readonly pid: number;
  readonly method: string;
  readonly cwd: string;
  readonly params: Record<string, unknown>;
  readonly env?: { name: string; value: string }[];
}

export interface Machine {
  /** SYMPATHY_HOME */
  readonly state: string;
  cli(args: string[], input?: string, cwd?: string): Promise<Ran>;
  /** プロジェクトのフォルダを作って登録し、実パスを返す */
  project(name: string, ...options: string[]): Promise<string>;
  /** 常駐を起こす（ハブへの接続は待たない）。終了コードで解決する */
  startDaemon(extra?: Record<string, string>): Promise<number | null>;
  stopDaemon(): Promise<void>;
  daemonOutput(): string;
  agentLog(): AgentEntry[];
  close(): Promise<void>;
}

export interface World extends Machine {
  readonly hub: FakeHub;
  /** 常駐を起こし、ハブに登録するまで待つ */
  /** `extra` は、この起動だけの環境変数 */
  daemon(extra?: Record<string, string>): Promise<void>;
}

/** ハブに login した機械を作る */
export async function makeMachine(
  url: string,
  key: string,
  command: readonly string[] = COMMAND,
  extraEnv: Record<string, string> = {},
): Promise<Machine> {
  // ソケットの場所は短くないといけないので、短い場所に作る。Linux の制限の中の /tmp は別物なので、ホームの下
  const base = realpathSync(mkdtempSync(join(process.platform === 'linux' ? homedir() : '/tmp', 'sy-')));
  const home = join(base, 'h');
  const state = join(base, 's');
  const bin = join(base, 'bin');
  // Linux の制限の中で書けるのは、プロジェクトとエージェントの記録の場所だけ（偽のエージェントは agy の記録の場所に書く）
  const log =
    process.platform === 'linux' ? join(home, '.gemini/antigravity-cli/log/agent.jsonl') : join(base, 'agent.jsonl');
  for (const dir of [home, bin]) mkdirSync(dir);
  mkdirSync(dirname(log), { recursive: true });
  // どのエージェントも、同じ偽のもの（claude・codex は本体の CLI も探される）
  for (const name of ['agy', 'claude-agent-acp', 'claude', 'codex-acp', 'codex'])
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(here, 'fake-agent.ts')}" "$@"\n`, {
      mode: 0o755,
    });
  const env = {
    PATH: '/usr/bin:/bin',
    ...extraEnv,
    HOME: home,
    SYMPATHY_HOME: state,
    SYMPATHY_AGENT_PATH_DIR: bin,
    // 選択肢の調査は、会話の数を数えるテストの邪魔になるので、既定では止める
    SYMPATHY_NO_PROBE: '1',
    FAKE_LOG: log,
  };
  let daemon: ChildProcess | null = null;
  let output = '';

  const cli = (args: string[], input = '', cwd = base): Promise<Ran> =>
    new Promise((done) => {
      const child = spawn(command[0] ?? '', [...command.slice(1), ...args], { env, cwd });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += String(d);
      });
      child.stderr.on('data', (d) => {
        stderr += String(d);
      });
      // 入力を読まずに終わるコマンドでは、書く側が EPIPE になる
      child.stdin.on('error', (e: NodeJS.ErrnoException) => {
        if (e.code !== 'EPIPE') throw e;
      });
      child.stdin.end(input);
      child.on('close', (code) => done({ code, stdout, stderr }));
    });

  const ok = async (args: string[], input?: string): Promise<void> => {
    const ran = await cli(args, input);
    if (ran.code !== 0) throw new Error(`${args.join(' ')}: ${ran.stderr}`);
  };
  await ok(['login', url], `${key}\n`);

  const stopDaemon = async (): Promise<void> => {
    const child = daemon;
    daemon = null;
    if (child === null || child.exitCode !== null) return;
    const closed = new Promise<void>((done) => child.once('close', () => done()));
    child.kill('SIGTERM');
    await closed;
  };

  return {
    state,
    cli,
    async project(name, ...options) {
      const dir = join(base, name);
      if (!existsSync(dir)) mkdirSync(dir);
      await ok(['add', dir, '--agent', 'agy', ...options]);
      return dir;
    },
    startDaemon(extra = {}) {
      const child = spawn(command[0] ?? '', [...command.slice(1), 'daemon'], { env: { ...env, ...extra }, cwd: base });
      daemon = child;
      child.stdout.on('data', (d) => {
        output += String(d);
      });
      child.stderr.on('data', (d) => {
        output += String(d);
      });
      return new Promise((done) => child.once('close', done));
    },
    stopDaemon,
    daemonOutput: () => output,
    agentLog: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter((l) => l !== '')
            .map((l) => JSON.parse(l) as AgentEntry)
        : [],
    async close() {
      await stopDaemon();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

export async function makeWorld(extraEnv: Record<string, string> = {}): Promise<World> {
  const hub = await startFakeHub();
  const machine = await makeMachine(hub.url, KEY, COMMAND, extraEnv);
  return {
    ...machine,
    hub,
    async daemon(extra) {
      const seen = hub.frames.length;
      void machine.startDaemon(extra);
      await hub
        .waitFor('status', (_f, r) => hub.frames.indexOf(r) >= seen)
        .catch((e: unknown) => {
          throw new Error(`daemon did not register: ${machine.daemonOutput()}\n${String(e)}`);
        });
    },
    async close() {
      await machine.close();
      await hub.close();
    },
  };
}

/** テストがよく使う読み方。`World` はテストごとに作り直すので、呼ぶたびに取る */
export function worldHelpers(world: () => World) {
  return {
    /** その依頼の `done` が、ハブに届くのを待つ */
    done: (id: string) => world().hub.waitFor('done', (f) => f.id === id),
    /** 偽のエージェントが記録した、その method の呼び出し */
    methods: (method: string) =>
      world()
        .agentLog()
        .filter((e) => e.method === method),
  };
}
