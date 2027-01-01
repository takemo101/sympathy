// `sympathy admin …`（F24）：管理者の鍵で、管理画面と同じ操作をする。
// この端末で CLI を使えるもの（手元のエージェントも）は、管理者の操作ができる。常駐が起こすエージェントは config.json を読めない
import { readFileSync } from 'node:fs';
import { type HubRequest, only, onOff, parseArgs, printJson, readSecretLine, session, workspace } from './cli.ts';
import { isKey, loadConfig, saveConfig } from './config.ts';
import { ensureHome } from './files.ts';
import { hubJson } from './hub.ts';
import { field, listField, textField } from './json.ts';

const USAGE = `使い方（管理画面の「端末」で発行した、管理者の鍵が要ります）:
  sympathy admin key                   鍵を標準入力から読んで保存する（空で削除）
  sympathy admin status                端末・プロジェクト・接続の記録
  sympathy admin machine add <名前>    端末を足して、端末のキーを出す
  sympathy admin machine set <名前> [--rotate-days N] [--manage on|off] [--reach on|off]
  sympathy admin machine rekey|revoke <名前>
  sympathy admin workspaces
  sympathy admin workspace create|update|add|remove|member …   （sympathy workspace と同じ指定）
  sympathy admin workspace delete <ID>
  sympathy admin session create|update …                        （sympathy session と同じ指定）
  sympathy admin session delete <ワークスペースID> <セッションID>
  sympathy admin session send <ワークスペースID> <セッションID> <本文>|- --to 宛先[,宛先]
  sympathy admin session stop <ワークスペースID> <セッションID> <依頼ID>
  sympathy admin session models <ワークスペースID> <セッションID> <宛先> [--model 値] [--effort 値]
  sympathy admin messages [--workspace ID] [--session ID]
  sympathy admin message show|delete <ID>
  sympathy admin files [--workspace ID] [--session ID]
  sympathy admin file delete <ID>
  sympathy admin people                メンバー・招待・ワークスペース
  sympathy admin invite <ワークスペースID>...   招待リンクを作る
  sympathy admin approve|reject <招待ID>
  sympathy admin person set <メール> --workspaces ID[,ID]
  sympathy admin person remove <メール>
  sympathy admin connections
  sympathy admin connection save <名前> [--url URL] [--methods GET,POST] [--header 名前] [--secret] [--per-minute N] [--workspaces ID[,ID]]
                                       省いた指定は、いまの値のまま。--secret はヘッダーの値を標準入力から読む
  sympathy admin connection delete <名前>
  sympathy admin artifacts <ワークスペースID>
  sympathy admin artifact delete <ID>`;

const ROOT = '/v1/admin';
const at = (...parts: readonly string[]): string => `${ROOT}/${parts.map(encodeURIComponent).join('/')}`;
const comma = (value: string): string[] => value.split(',').filter((v) => v !== '');

async function saveKey(): Promise<void> {
  const key = await readSecretLine('管理者の鍵を貼り付けて Enter（空で削除）: ');
  const home = ensureHome();
  const config = loadConfig(home);
  if (key !== '' && (!isKey(key) || !key.startsWith('syad_'))) throw new Error('管理者の鍵の形が違います');
  if (key !== '' && config.hub === null) throw new Error('先に sympathy login してください');
  saveConfig(home, { ...config, adminKey: key === '' ? null : key });
  console.log(key === '' ? '管理者の鍵を消しました' : '管理者の鍵を保存しました');
}

/** 一覧の絞り込み */
function scoped(args: readonly string[]): string {
  const options = parseArgs(args, ['--workspace', '--session'], []);
  only(options, 0);
  const workspaceId = options.values.get('--workspace');
  const sessionId = options.values.get('--session');
  if (workspaceId === undefined) return '';
  const query = `?workspace=${encodeURIComponent(workspaceId)}`;
  return sessionId === undefined ? query : `${query}&session=${encodeURIComponent(sessionId)}`;
}

async function machine(args: readonly string[], request: HubRequest): Promise<void> {
  const action = args[0] ?? '';
  const options = parseArgs(args.slice(1), ['--rotate-days', '--manage', '--reach'], []);
  const [name = ''] = only(options, 1);
  if (action === 'add') console.log(textField(await request('POST', at('machines'), { name }), 'key'));
  else if (action === 'rekey') console.log(textField(await request('POST', at('machines', name, 'rekey'), {}), 'key'));
  else if (action === 'revoke') await request('POST', at('machines', name, 'revoke'), {});
  else if (action === 'set') {
    const body: Record<string, unknown> = {};
    const days = options.values.get('--rotate-days');
    const manage = options.values.get('--manage');
    const reach = options.values.get('--reach');
    if (days !== undefined) body.rotateDays = Number(days);
    if (manage !== undefined) body.manage = onOff(manage, '--manage');
    if (reach !== undefined) body.reach = onOff(reach, '--reach');
    await request('POST', at('machines', name), body);
  } else throw new Error(USAGE);
}

async function sessionAdmin(args: readonly string[], request: HubRequest): Promise<void> {
  const action = args[0] ?? '';
  if (action === 'create' || action === 'update') return session(args, request, at('workspaces'));
  const options = parseArgs(args.slice(1), ['--to', '--model', '--effort'], []);
  const [workspaceId = '', sessionId = '', third = ''] = options.positional;
  if (sessionId === '') throw new Error(USAGE);
  const of = (what: string): string => at('workspaces', workspaceId, 'sessions', sessionId, what);
  if (action === 'delete') await request('POST', of('delete'), {});
  else if (action === 'send') {
    const body = third === '-' ? readFileSync(0, 'utf8') : third;
    await request('POST', of('send'), { to: comma(options.values.get('--to') ?? ''), body });
  } else if (action === 'stop') await request('POST', of('stop'), { id: third });
  else if (action === 'models') {
    const model = options.values.get('--model') ?? '';
    const effort = options.values.get('--effort') ?? '';
    await request('POST', of('models'), { address: third, model, effort });
  } else throw new Error(USAGE);
}

/** 接続先の保存は置き換えなので、省いた指定には、いまの値を入れる */
async function saveConnection(args: readonly string[], request: HubRequest): Promise<void> {
  const options = parseArgs(args, ['--url', '--methods', '--header', '--per-minute', '--workspaces'], ['--secret']);
  const [name = ''] = only(options, 1);
  const found = listField(await request('GET', at('connections'), null), 'connections');
  const old = found.find((c) => field(c, 'name') === name);
  const given = (flag: string): string | undefined => options.values.get(flag);
  const methods = given('--methods');
  const workspaces = given('--workspaces');
  const secret = options.values.has('--secret') ? await readSecretLine('ヘッダーの値を貼り付けて Enter: ') : '';
  await request('POST', at('connections'), {
    name,
    base: given('--url') ?? textField(old, 'base'),
    methods:
      methods !== undefined ? comma(methods.toUpperCase()) : old === undefined ? ['GET'] : listField(old, 'methods'),
    header: given('--header') ?? textField(old, 'header'),
    secret,
    perMinute: Number(given('--per-minute') ?? field(old, 'perMinute') ?? 60),
    workspaces: workspaces !== undefined ? comma(workspaces) : listField(old, 'workspaces'),
  });
}

async function run(noun: string, args: readonly string[], request: HubRequest): Promise<void> {
  const show = async (path: string): Promise<void> => printJson(await request('GET', path, null));
  const action = args[0] ?? '';
  const rest = args.slice(1);
  const target = (): string => only(parseArgs(rest, [], []), 1)[0] ?? '';
  if (noun === 'status') return show(at('overview'));
  if (noun === 'machine') return machine(args, request);
  if (noun === 'workspaces') return show(at('workspaces'));
  if (noun === 'workspace') {
    if (action !== 'delete') return workspace(args, request, at('workspaces'));
    await request('POST', at('workspaces', target(), 'delete'), {});
  } else if (noun === 'session') await sessionAdmin(args, request);
  else if (noun === 'messages') return show(`${at('messages')}${scoped(args)}`);
  else if (noun === 'message' && action === 'show') return show(at('messages', target()));
  else if (noun === 'message' && action === 'delete') await request('POST', at('messages', target(), 'delete'), {});
  else if (noun === 'files') return show(`${at('files')}${scoped(args)}`);
  else if (noun === 'file' && action === 'delete') await request('POST', at('files', target(), 'delete'), {});
  else if (noun === 'people') return show(at('people'));
  else if (noun === 'invite') {
    const workspaces = parseArgs(args, [], []).positional;
    const made = await request('POST', at('people', 'invite'), { workspaces });
    console.log(`${loadConfig(ensureHome()).hub ?? ''}${textField(made, 'path')}`);
  } else if (noun === 'approve' || noun === 'reject') {
    const [invite = ''] = only(parseArgs(args, [], []), 1);
    await request('POST', at('people', noun), { invite });
  } else if (noun === 'person' && action === 'set') {
    const options = parseArgs(rest, ['--workspaces'], []);
    const [email = ''] = only(options, 1);
    const workspaces = options.values.get('--workspaces');
    if (workspaces === undefined) throw new Error(USAGE);
    await request('POST', at('people', 'workspaces'), { email, workspaces: comma(workspaces) });
  } else if (noun === 'person' && action === 'remove')
    await request('POST', at('people', 'remove'), { email: target() });
  else if (noun === 'connections') return show(at('connections'));
  else if (noun === 'connection' && action === 'save') await saveConnection(rest, request);
  else if (noun === 'connection' && action === 'delete') {
    await request('POST', at('connections', 'delete'), { name: target() });
  } else if (noun === 'artifacts') {
    const [id = ''] = only(parseArgs(args, [], []), 1);
    return show(`${at('artifacts')}?workspace=${encodeURIComponent(id)}`);
  } else if (noun === 'artifact' && action === 'delete') await request('POST', at('artifacts', target(), 'delete'), {});
  else throw new Error(USAGE);
}

export async function admin(args: readonly string[]): Promise<void> {
  const noun = args[0] ?? '';
  if (noun === 'key') return saveKey();
  if (noun === '') throw new Error(USAGE);
  const config = loadConfig(ensureHome());
  const { hub, adminKey, access } = config;
  if (hub === null || adminKey === null) {
    throw new Error('管理者の鍵がありません。画面の「端末」で発行して、sympathy admin key で保存してください');
  }
  await run(noun, args.slice(1), (method, path, body) => hubJson(hub, adminKey, access, method, path, body));
}
