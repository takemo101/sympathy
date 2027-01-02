// `sympathy access setup`：画面（`/admin`）のログインを Cloudflare Access にする（F27）。
// パスを指定した Access アプリを作り（Worker の全体を守ると、端末の WebSocket が切れる）、ハブに値を設定する。
// API トークンは、この 1 回に使うだけで保存しない（wrangler のログインには、Access を操作する権限がない）

import { only, parseArgs } from './cli-args.ts';
import { account, CONFIG, deployRecord, failed, findSource, wrangler } from './cli-cloudflare.ts';
import { confirm, readSecretLine } from './cli-io.ts';
import { loadConfig } from './config.ts';
import { ensureHome } from './files.ts';
import { field, listField, parseJson, textField } from './json.ts';
import { visible } from './lines.ts';
import { capture } from './process.ts';

const API_MS = 60_000;
const PAGE = 50;
const EMAIL = /^[^\s@,]+@[^\s@,]+$/;

/** wrangler と同じ環境変数で、API の場所を変えられる */
const apiBase = (): string => process.env.CLOUDFLARE_API_BASE_URL || 'https://api.cloudflare.com/client/v4';

/** 応えの本体。断られたら、理由を投げる */
async function api(token: string, method: string, path: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${apiBase()}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(API_MS),
  });
  const answer = parseJson(await response.text());
  if (!response.ok || field(answer, 'success') !== true) {
    const why = listField(answer, 'errors')
      .map((e) => textField(e, 'message'))
      .join('、');
    throw new Error(
      visible(`Cloudflare の API が断りました（${String(response.status)}）${why === '' ? '' : `：${why}`}`),
    );
  }
  return answer;
}

/** チームの URL。Zero Trust を有効にしていないと、読めない */
async function teamDomain(token: string, accountId: string): Promise<string> {
  const answer = await api(token, 'GET', `/accounts/${accountId}/access/organizations`, null);
  const domain = textField(field(answer, 'result'), 'auth_domain');
  if (domain === '')
    throw new Error('Zero Trust のチーム名がありません。Cloudflare の画面で Zero Trust を有効にしてください');
  return `https://${domain}`;
}

/**
 * 招待した人がログインできる方法があるか。新しい Zero Trust の既定は、Cloudflare アカウントのメンバーだけ
 * （One-time PIN は自動で追加されない）
 */
async function guestsCanSignIn(token: string, accountId: string, app: unknown): Promise<boolean> {
  const answer = await api(token, 'GET', `/accounts/${accountId}/access/identity_providers`, null);
  // 既にあるアプリが方法を絞っていれば、その中だけを見る
  const only = listField(app, 'allowed_idps');
  return listField(answer, 'result').some(
    (p) =>
      (only.length === 0 || only.includes(textField(p, 'id'))) &&
      (textField(p, 'type') !== 'cloudflare' || field(field(p, 'config'), 'restrict_to_account_members') !== true),
  );
}

const GUEST_LOGIN = `招待した人は、いまのログイン方法では入れません（Cloudflare アカウントのメンバーだけです）。
招待するなら、Cloudflare の画面の Zero Trust → Integrations（統合）→ Identity providers で One-time PIN を追加してください`;

/** そのパスを守るアプリ。なければ null（作り直して 2 つにしない） */
async function findApp(token: string, accountId: string, target: string): Promise<unknown> {
  for (let page = 1; ; page += 1) {
    const path = `/accounts/${accountId}/access/apps?page=${String(page)}&per_page=${String(PAGE)}`;
    const apps = listField(await api(token, 'GET', path, null), 'result');
    const found = apps.find(
      (app) =>
        textField(app, 'domain') === target ||
        listField(app, 'destinations').some((d) => textField(d, 'uri') === target),
    );
    if (found !== undefined) return found;
    if (apps.length < PAGE) return null;
  }
}

/** そのまま使えるアプリか：人がログインして通る許可があり、ログインなしで通す規則がない */
function reusable(app: unknown): boolean {
  const decisions = listField(app, 'policies').map((p) => textField(p, 'decision'));
  return (
    textField(app, 'type') === 'self_hosted' &&
    decisions.includes('allow') &&
    !decisions.includes('bypass') &&
    !decisions.includes('non_identity')
  );
}

async function createApp(token: string, accountId: string, target: string, only: readonly string[]): Promise<unknown> {
  // 1 件ずつ足す（`map` の結果と 2 つの形の和にすると、コンパイル後は写しになる）
  const include: unknown[] = only.length === 0 ? [{ everyone: {} }] : [];
  for (const email of only) include.push({ email: { email } });
  const answer = await api(token, 'POST', `/accounts/${accountId}/access/apps`, {
    name: 'sympathy admin',
    type: 'self_hosted',
    domain: target,
    destinations: [{ type: 'public', uri: target }],
    session_duration: '24h',
    policies: [{ name: 'sympathy', decision: 'allow', include }],
  });
  return field(answer, 'result');
}

/** ハブの URL：指定、前の配備、この端末のログイン先の順 */
function hubHost(given: string | undefined, last: string): string {
  const url = given ?? (last !== '' ? last : (loadConfig(ensureHome()).hub ?? ''));
  if (url === '') throw new Error('ハブの URL がわかりません。--url で指定してください');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:')
    throw new Error(`Cloudflare に配備したハブの URL（https）を指定してください：${url}`);
  return parsed.host;
}

async function setup(args: readonly string[]): Promise<void> {
  const options = parseArgs(args, ['--email', '--only', '--url', '--dir'], ['--yes']);
  only(options, 0);
  const email = (options.values.get('--email') ?? '').toLowerCase();
  if (!EMAIL.test(email)) throw new Error('--email に、管理者がログインに使うメールを指定してください');
  const listed = (options.values.get('--only') ?? '').split(',').filter((v) => v !== '');
  // 絞るつもりの指定が空だと、誰でも通すアプリになる
  if (options.values.has('--only') && listed.length === 0) throw new Error('--only にメールがありません');
  if (listed.some((v) => !EMAIL.test(v))) throw new Error('--only はメールをコンマで区切ってください');
  // 管理者を締め出さない
  const allowed = listed.length === 0 ? [] : [...new Set([email, ...listed.map((v) => v.toLowerCase())])];

  const { last } = deployRecord();
  const source = findSource(options.values.get('--dir'), textField(last, 'source'));
  const host = hubHost(options.values.get('--url'), textField(last, 'url'));
  const target = `${host}/admin`;
  const chosen = await account(source, textField(last, 'account'));

  const token = await readSecretLine(
    'Cloudflare の API トークン（Access: Apps and Policies の編集と、Organizations の読み取り）を貼って Enter: ',
  );
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('API トークンの形が違います');
  const team = await teamDomain(token, chosen.id);
  const existing = await findApp(token, chosen.id, target);
  const guests = await guestsCanSignIn(token, chosen.id, existing);
  if (existing !== null) {
    const fix = 'Cloudflare の画面でそのアプリを直すか削除してから、やり直してください';
    if (!reusable(existing)) {
      throw new Error(`${target} には、ログインで通れる形になっていないアプリがあります。${fix}`);
    }
    // 既にあるポリシーは変えないので、絞った指定は効かない
    if (listed.length > 0) throw new Error(`${target} には既にアプリがあり、--only は反映されません。${fix}`);
  }

  console.log(`アカウント：${visible(chosen.name)}
守る場所：https://${visible(target)}
チーム：${visible(team)}
通す人：${existing !== null ? '既にあるアプリのポリシーのまま（あなたが通れるかは確かめていません）' : allowed.length === 0 ? 'ログインできた人（使えるかはハブが決める）' : allowed.join('、')}
管理者：${email}
設定すると、管理トークンではログインできなくなります`);
  if (!options.values.has('--yes')) await confirm('よろしいですか', '何も変えませんでした');

  const app = existing ?? (await createApp(token, chosen.id, target, allowed));
  const audience = textField(app, 'aud');
  if (audience === '') throw new Error('Access アプリの AUD が読めません。何も設定していません');
  // まとめて 1 回で設定する：一部だけだと、誰もログインできない
  const secrets = { ACCESS_TEAM_DOMAIN: team, ACCESS_USER_AUD: audience, ADMIN_EMAIL: email };
  process.env.CLOUDFLARE_ACCOUNT_ID = chosen.id;
  const put = wrangler(['secret', 'bulk', '-c', CONFIG]);
  const done = await capture(source, 'pnpm', put, JSON.stringify(secrets));
  if (done.code !== 0) throw failed('ハブへの設定（もう一度実行できます）', done.err);

  if (!guests) console.log(GUEST_LOGIN);
  console.log(`設定しました。https://${host}/admin を開くと、Access のログインになります（反映に少しかかることがあります）。
発行した API トークンは、Cloudflare の画面で削除してください。
元に戻すには：pnpm exec wrangler secret delete ACCESS_USER_AUD と ADMIN_EMAIL（-c ${CONFIG}）のあと、Access アプリを削除`);
}

export async function access(args: readonly string[]): Promise<void> {
  if (args[0] !== 'setup') throw new Error('sympathy access setup --email <管理者のメール> を指定してください');
  await setup(args.slice(1));
}
