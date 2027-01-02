// omp・opencode・pi・grok：書ける場所が狭いこと、omp のコマンドの形の道具の見分け、pi の訳し役。

import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AgentKind } from '../../shared/protocol.ts';
import { allows } from '../src/acp/permission.ts';
import { hasStaleLogin, PROFILES } from '../src/acp/profiles.ts';
import { sandboxRules } from '../src/acp/seatbelt.ts';
import { MACHINE } from './fake-hub.ts';
import { makeWorld, type World } from './harness.ts';

const profileOf = (id: AgentKind) => {
  const profile = PROFILES.find((p) => p.id === id);
  if (profile === undefined) throw new Error(id);
  return profile;
};

describe('omp tool calls with read access', () => {
  const ask = (input: Record<string, unknown>): boolean =>
    allows(
      { id: 't', kind: 'execute', title: '', name: 'bash', paths: [], input, meta: undefined },
      {
        access: 'read',
        isSympathy: profileOf('omp').isSympathy,
        privateDir: '/nonexistent/state',
        inbox: '/nonexistent/state/inbox',
        root: '/nonexistent/project',
        readsByCommand: false,
      },
    );

  it.each([
    'mcp__sympathy_list_peers',
    // 実物の omp が出した形
    "mcp__sympathy_list_peers - <<'JSON'\n{}\nJSON",
    'mcp__sympathy_send - <<\'JSON\'\n{"to":"a/b","body":"$(x); `y`","files":["out.png"]}\nJSON',
    'cat <<\'EOF\' | mcp__sympathy_send -\n{"to":"a/b","body":"c"}\nEOF',
    "mcp__sympathy_list_peers 2>&1 || true; echo ---; mcp__sympathy_attach_file --path 'a b.png'",
  ])('allows %j', (command) => {
    expect(ask({ command })).toBe(true);
  });

  it.each([
    'mcp__sympathy_list_peers; rm -rf .',
    'mcp__sympathy_list_peers && touch x',
    'mcp__sympathy_list_peers | sh',
    'mcp__sympathy_list_peers > notes.txt',
    'mcp__sympathy_send body="$(cat .env)"',
    'mcp__sympathy_send @.env',
    'mcp__sympathy_send - <<JSON\n$(touch x)\nJSON',
    // 区切りのあとに、別のコマンドを続ける
    "mcp__sympathy_send - <<'JSON'\n{}\nJSON\ntouch x\nJSON",
    "mcp__other_tool - <<'JSON'\n{}\nJSON",
    './mcp__sympathy_list_peers',
    'touch x',
  ])('refuses %j', (command) => {
    expect(ask({ command })).toBe(false);
  });

  it('refuses a sympathy command that changes where it runs or keeps running', () => {
    const command = 'mcp__sympathy_list_peers';
    expect(ask({ command, env: { PATH: '/tmp/x' } })).toBe(false);
    expect(ask({ command, cwd: '/tmp/x' })).toBe(false);
    expect(ask({ command, name: 'service' })).toBe(false);
  });
});

describe('logins that the sandbox cannot save', () => {
  let home: string;

  beforeAll(() => {
    home = mkdtempSync('/tmp/sy-lg-');
    mkdirSync(join(home, '.pi/agent'), { recursive: true });
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  const stale = (auth: unknown): boolean => {
    writeFileSync(join(home, '.pi/agent/auth.json'), JSON.stringify(auth));
    return hasStaleLogin(profileOf('pi'), home);
  };

  it('does not run an agent whose OAuth token would have to be refreshed', () => {
    const hour = 3_600_000;
    expect(stale({ a: { type: 'oauth', expires: Date.now() - hour } })).toBe(true);
    expect(stale({ a: { type: 'oauth', expires: Date.now() + 60_000 } })).toBe(true);
    expect(
      stale({
        a: { type: 'oauth', expires: Date.now() + hour },
        b: { type: 'oauth', expires: 0 },
        c: { type: 'api_key', key: 'k' },
        // 長く使っていないログインは、起動を止めない
        d: { type: 'oauth', expires: Date.now() - 60 * 24 * hour },
      }),
    ).toBe(false);
    expect(hasStaleLogin(profileOf('opencode'), home)).toBe(false);
  });
});

describe.skipIf(process.platform !== 'darwin')('sandbox for each agent', () => {
  let base: string;
  let root: string;
  let home: string;
  /** Claude がこのプロジェクトの会話を置く場所 */
  let claudeProject: string;

  beforeAll(() => {
    // 一時フォルダの下は、制限の中でも書けてしまうので、ホームの規則は外の場所で確かめる
    base = realpathSync(mkdtempSync(fileURLToPath(new URL('../../node_modules/.sy-ag-', import.meta.url))));
    root = join(base, 'project');
    home = join(base, 'home');
    claudeProject = `.claude/projects/${root.replace(/[^a-zA-Z0-9]/g, '-')}`;
    mkdirSync(root);
    mkdirSync(join(base, 'state'));
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const rules = (agent: AgentKind, userHome: string = home, projectRoot: string = root): string => {
    const profile = profileOf(agent);
    return sandboxRules({
      root: projectRoot,
      access: 'write',
      userHome,
      privateDir: join(base, 'state'),
      readable: [],
      writable: [],
      stateDirs:
        profile.sessionDir === null ? profile.stateDirs : [...profile.stateDirs, profile.sessionDir(projectRoot)],
      stateFiles: profile.stateFiles,
      statePrefixes: profile.statePrefixes,
    });
  };

  const run = (profile: string, argv: string[], cwd: string = root): Promise<boolean> => {
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, ...argv], { cwd, stdio: 'ignore' });
    const { promise, resolve } = Promise.withResolvers<boolean>();
    child.on('close', (code) => resolve(code === 0));
    return promise;
  };
  const put = (file: string): void => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'original');
  };

  // 利用者がエージェントを起こすと、読み込む・実行する・従うもの（実際の配置）。どのエージェントも書けない
  const laterRun = [
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.claude.json',
    '.claude.json.tmp.1',
    '.claude/CLAUDE.md',
    '.claude/hooks/h.sh',
    '.claude/commands/c.md',
    '.claude/agents/a.md',
    '.claude/skills/s/SKILL.md',
    '.claude/plugins/p/plugin.json',
    '.claude/rules/r.md',
    '.claude/shell-snapshots/snapshot-zsh-1.sh',
    '.claude/session-env/u/hook-1.sh',
    '.claude/sessions/1.json',
    '.claude/cache/model-catalog/m.json',
    '.claude/projects/-other-project/memory/MEMORY.md',
    '.claude/projects/-other-project/s.jsonl',
    '.cache/claude/staging/claude',
    '.local/share/claude/versions/claude',
    '.local/bin/claude',
    '.codex/config.toml',
    '.codex/hooks.json',
    '.codex/AGENTS.md',
    '.codex/rules/default.rules',
    '.codex/prompts/p.md',
    '.codex/skills/s/SKILL.md',
    '.codex/plugins/cache/p.json',
    '.codex/cache/codex_apps_tools/t.json',
    '.codex/models_cache.json',
    '.codex/shell_snapshots/s.sh',
    '.codex/tmp/arg0/codex-arg0x/apply_patch',
    '.codex/sqlite/codex-dev.db',
    '.codex/state_5.sqlite-wal',
    '.codex/goals_1.sqlite',
    '.codex/queue_1.sqlite',
    '.codex/memories_1.sqlite',
    '.gemini/settings.json',
    '.gemini/GEMINI.md',
    '.gemini/config/hooks.json',
    '.gemini/config/mcp_config.json',
    '.gemini/config/plugins/p/plugin.json',
    '.gemini/skills/s/SKILL.md',
    '.gemini/antigravity-cli/settings.json',
    '.gemini/antigravity-cli/mcp_config.json',
    '.gemini/antigravity-cli/mcp/other/tool.json',
    '.gemini/antigravity-cli/knowledge/k.md',
    '.gemini/antigravity-cli/bin/agentapi',
    '.agents/skills/s/SKILL.md',
    '.omp/agent/extensions/x.ts',
    '.omp/agent/config.yml',
    '.omp/agent/mcp.json',
    '.omp/agent/tools/yt-dlp',
    '.omp/agent/models.db',
    '.omp/agent/skill-descriptions.db',
    '.omp/agent/cache/touch-hook/hook.cjs',
    '.omp/natives/1/pi_natives.node',
    '.omp/plugins/p/index.js',
    '.omp/run/daemon/services/s',
    '.omp/run/daemon/modules/mcp/cache.db',
    'Library/Application Support/Tern/omp/bin/omp',
    '.opencode/bin/opencode',
    '.config/opencode/opencode.json',
    '.config/opencode/plugins/x.js',
    '.cache/opencode/bin/opencode-pty',
    '.cache/opencode/npm/pkg/index.js',
    '.local/share/opencode/snapshot/1/config',
    '.local/share/opencode/auth.json',
    '.local/state/opencode/service.json',
    '.pi/agent/extensions/x.ts',
    '.pi/agent/settings.json',
    '.pi/agent/auth.json',
    '.pi/agent/models-store.json',
    '.pi/agent/bin/rg',
    '.pi/agent/npm/node_modules/p/index.js',
    '.pi/agent/skills/s/SKILL.md',
    '.grok/downloads/grok',
    '.grok/bin/grok',
    '.grok/hooks/h.sh',
    '.grok/config.toml',
    '.grok/models_cache.json',
    '.grok/installed-plugins/p',
    '.bun/bin/pi',
  ];
  // 会話の記録と認証
  const records = (): Record<AgentKind, string[]> => ({
    claude: [`${claudeProject}/s.jsonl`, '.claude/.credentials.json', '.claude/debug/d.txt'],
    codex: ['.codex/sessions/2026/r.jsonl', '.codex/auth.json', '.codex/history.jsonl'],
    agy: ['.gemini/antigravity-cli/conversations/c.db', '.gemini/antigravity-cli/antigravity-oauth-token-unified'],
    omp: ['.omp/agent/sessions/s.jsonl', '.omp/agent/agent.db-wal'],
    opencode: ['.local/share/opencode/log/opencode.log', '.local/share/opencode/opencode.db-wal'],
    pi: ['.pi/agent/sessions/s.jsonl'],
    grok: ['.grok/sessions/s.jsonl', '.grok/auth.json.lock'],
  });

  it.each(['claude', 'codex', 'agy', 'omp', 'opencode', 'pi', 'grok'] as const)(
    '%s can keep its records but not change what any of the user’s agents runs or obeys later',
    async (agent) => {
      for (const file of [...laterRun, ...records()[agent]]) put(join(home, file));
      const profile = rules(agent);
      // 1 つのシェルでまとめて書き、変わったかを見る
      const write = (files: string[]): string => files.map((f) => `(echo new > '${join(home, f)}')`).join('; ');
      await run(profile, ['/bin/sh', '-c', `${write(records()[agent])}; ${write(laterRun)}`]);
      for (const file of records()[agent]) expect(readFileSync(join(home, file), 'utf8'), file).toBe('new\n');
      for (const file of laterRun) expect(readFileSync(join(home, file), 'utf8'), file).toBe('original');
    },
  );

  it('does not let an agent move, replace or link its way into those places', async () => {
    const memory = `${claudeProject}/memory`;
    for (const file of [...laterRun, `${claudeProject}/s.jsonl`, '.codex/sessions/r.jsonl']) put(join(home, file));
    put(join(root, 'prepared/memory/MEMORY.md'));
    const attempts: [AgentKind, string][] = [
      ['claude', 'mv "$H/.claude" "$H/c"'],
      ['claude', 'mv "$H/.config" "$H/c"'],
      ['claude', 'mv "$H/.claude/hooks" hooks'],
      ['claude', `mkdir "$H/${memory}"`],
      ['claude', `mv prepared/memory "$H/${memory}"`],
      ['claude', `mv "$H/${claudeProject}" moved`],
      ['claude', `perl -e 'rename("prepared", "$ENV{H}/${claudeProject}") or die'`],
      ['claude', 'echo x > "$H/.CLAUDE/Settings.json"'],
      ['claude', 'ln "$H/.claude/settings.json" linked && echo x >> linked'],
      ['claude', `ln -s "$H/.zshrc" "$H/${claudeProject}/link.jsonl"`],
      // 記録の置き場を、リンクに替えて、次の起動で開けさせる
      ['codex', 'rm -rf "$H/.codex/sessions"; ln -s "$H" "$H/.codex/sessions"'],
      ['codex', 'mv "$H/.codex/sessions" kept'],
    ];
    for (const [agent, script] of attempts)
      expect(await run(rules(agent), ['/bin/sh', '-c', `H='${home}'; export H; ${script}`]), script).toBe(false);
    expect(lstatSync(join(home, '.codex/sessions')).isDirectory()).toBe(true);
    expect(existsSync(join(home, memory))).toBe(false);
    expect(readFileSync(join(home, '.claude/settings.json'), 'utf8')).toBe('original');
    expect(existsSync(join(home, claudeProject))).toBe(true);
  });

  it('keeps them unwritable when the project folder overlaps an agent’s home', async () => {
    const inside = join(home, '.config');
    put(join(inside, 'opencode/opencode.json'));
    put(join(inside, 'other.txt'));
    const profile = rules('claude', home, inside);
    expect(await run(profile, ['/bin/sh', '-c', 'echo x > other.txt'], inside)).toBe(true);
    for (const script of ['echo x > opencode/opencode.json', 'echo x > OpenCode/Opencode.json', 'mv opencode o'])
      expect(await run(profile, ['/bin/sh', '-c', script], inside), script).toBe(false);
    expect(readFileSync(join(inside, 'opencode/opencode.json'), 'utf8')).toBe('original');
  });

  it('keeps project configuration of these agents unwritable even with write access', async () => {
    const profile = rules('omp');
    const files = [
      '.omp/extensions/x.ts',
      '.pi/settings.json',
      '.grok/config.toml',
      '.opencode/p.js',
      '.gemini/settings.json',
    ];
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      expect(await run(profile, ['/bin/sh', '-c', `echo x > '${file}'`]), file).toBe(false);
      expect(existsSync(join(root, file)), file).toBe(false);
    }
    expect(await run(profile, ['/bin/sh', '-c', 'echo x > opencode.json'])).toBe(false);
    expect(await run(profile, ['/bin/sh', '-c', 'echo x > ordinary.json'])).toBe(true);
  });

  it('cannot reach a daemon that runs outside the sandbox', async () => {
    // UNIX ソケットの場所は短くないといけないので、/tmp の下に作る
    const short = realpathSync(mkdtempSync('/tmp/sy-sk-'));
    mkdirSync(join(short, '.omp/run'), { recursive: true });
    const listen = async (path: string) => {
      const server = createServer((socket) => socket.end());
      const { promise, resolve } = Promise.withResolvers<void>();
      server.listen(path, () => resolve());
      await promise;
      return server;
    };
    const daemon = await listen(join(short, '.omp/run/d.sock'));
    const other = await listen(join(short, 'o.sock'));
    const connect = (path: string): Promise<boolean> =>
      run(rules('omp', short), ['/bin/sh', '-c', `/usr/bin/nc -U '${path}' </dev/null`]);
    try {
      expect(await connect(join(short, 'o.sock'))).toBe(true);
      expect(await connect(join(short, '.omp/run/d.sock'))).toBe(false);
    } finally {
      daemon.close();
      other.close();
      rmSync(short, { recursive: true, force: true });
    }
  });
});

describe('pi', () => {
  let world: World | null = null;
  afterEach(async () => {
    await world?.close();
    world = null;
  });

  /** 偽の pi を置いて、pi のプロジェクトを 1 つ持つ常駐を起こす */
  async function start(...flags: string[]): Promise<{ machine: World; dir: string }> {
    const machine = await makeWorld();
    world = machine;
    const script = fileURLToPath(new URL('./fake-pi.ts', import.meta.url));
    writeFileSync(
      join(dirname(machine.state), 'bin', 'pi'),
      `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@" ${flags.join(' ')}\n`,
      { mode: 0o755 },
    );
    const dir = await machine.project('api', '--agent', 'pi');
    writeFileSync(join(dir, 'README.md'), 'persimmon\n');
    await machine.daemon();
    return { machine, dir };
  }

  it('gets the sympathy tools and asks before every other tool', async () => {
    const { machine, dir } = await start();
    machine.hub.peers = [
      { address: 'other/dev', agent: 'agy', access: 'read', description: 'verification peer', online: true },
    ];
    const message = machine.hub.deliver({
      to: `${MACHINE}/api`,
      body: '@read README.md\n@write README.md\n@peers',
    });
    const done = await machine.hub.waitFor('done', (f) => f.id === message.id);
    expect(done.ok, done.body).toBe(true);
    expect(done.body).toContain('read README.md: persimmon');
    expect(done.body).toContain('write README.md: blocked');
    expect(done.body).toContain('verification peer');
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('persimmon\n');
  });

  // 訳し役が送った指定は偽の pi の記録で見る。Linux の制限の中では、pi から記録の場所に書けない
  it.skipIf(process.platform !== 'darwin')(
    'offers pi models and thinking levels, and applies the asked ones through its RPC',
    async () => {
      const { machine } = await start();
      const deliver = (model: string, effort: string) =>
        machine.hub.deliver(
          { to: `${MACHINE}/api`, from: '@owner', session: 's1', body: '@read README.md' },
          [],
          [],
          null,
          {
            common: '',
            role: '',
            readOnly: false,
            attach: true,
            model,
            effort,
          },
        );
      // 深さは、選んだモデルのもの（`high` は、既定のモデルでは選べない）
      const message = deliver('a/vendor/large', 'high');
      const done = await machine.hub.waitFor('done', (f) => f.id === message.id);
      expect(done.ok, done.body).toBe(true);
      const sent = machine.agentLog().filter((e) => e.method.startsWith('set_'));
      expect(sent.map((e) => e.params)).toMatchObject([{ provider: 'a', modelId: 'vendor/large' }, { level: 'high' }]);
      const options = await machine.hub.waitFor('options', (f) => f.project === 'api');
      expect(options.options.models.map((m) => m.value)).toEqual(['a/small', 'a/vendor/large']);
    },
  );

  it('is not run when the permission extension did not load', async () => {
    const { machine } = await start('--broken');
    const message = machine.hub.deliver({ to: `${MACHINE}/api`, body: '@read README.md' });
    const done = await machine.hub.waitFor('done', (f) => f.id === message.id);
    expect(done.ok).toBe(false);
    expect(done.body).toContain('拡張を読み込めない');
    expect(machine.agentLog().filter((e) => e.method === 'pi-prompt')).toHaveLength(0);
  });
});
