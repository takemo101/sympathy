import { type Context, Hono } from 'hono';
import { isFileName, isName, isRotateDays } from '../../../shared/protocol.ts';
import { accessRequired } from '../access.ts';
import { hubOf } from '../env.ts';
import { parseMarkdown } from '../fences.ts';
import { receiveFile, serveFile } from '../file-http.ts';
import type { Scope } from '../hub-types.ts';
import { NAME_ERROR, nameOf } from '../manage-http.ts';
import { sameSecret } from '../secret.ts';
import { OWNER_ADDRESS } from '../store-types.ts';
import { artifactPages } from './artifact-routes.tsx';
import { signIn } from './auth.tsx';
import { LoginPage, NoticePage } from './auth-views.tsx';
import { chat } from './chat-routes.tsx';
import { type AdminEnv, notFound, shellOf } from './common.tsx';
import { FilesPage } from './file-views.tsx';
import { FRAME_CSP, FRAME_HEAD } from './frame.ts';
import { AdminKeyPage, KeyPage } from './key-views.tsx';
import { scopeQuery } from './layout.tsx';
import { InboxPage, MessagePage, MessagesPage } from './message-views.tsx';
import { type OverviewDialog, OverviewPage } from './overview-views.tsx';
import { people } from './people-routes.tsx';
import { endSession, startSession } from './session.ts';

export const admin = new Hono<AdminEnv>();

function contentPolicy(page: 'chat' | 'files' | 'artifact' | undefined, nonce: string, origin: string): string {
  // スクリプトは、同じサーバーの静的ファイルだけ。インラインと eval は許さない
  const base = "default-src 'none'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
  // アーティファクトの画面は、状態の読み書きと、自分の枠だけ。枠が別の場所へ移るのも止める
  if (page === 'artifact') {
    return `${base}; style-src 'nonce-${nonce}'; connect-src 'self'; frame-src ${origin}/admin/artifacts/`;
  }
  // 共有ファイルは、スクリプトが上げる
  if (page === 'files') return `${base}; style-src 'nonce-${nonce}'; connect-src 'self'`;
  if (page !== 'chat') return `${base}; style-src 'nonce-${nonce}'`;
  // Mermaid は、図の中に `<style>` と `style` 属性を作るので、style だけ緩める。
  // 本文の `style` は無害化で落とし、外への読み込みは `default-src 'none'` が止める。
  // `frame-src` は、枠が自分で別の場所へ移るのも止める。画像と映像・音声は、添えたファイルだけを読む
  const files = `${origin}/admin/files/`;
  return `${base}; style-src 'unsafe-inline'; connect-src 'self'; img-src data: ${files}; media-src ${files}; frame-src ${origin}/admin/messages/`;
}

admin.use('*', async (c, next) => {
  const nonce = crypto.randomUUID();
  c.set('nonce', nonce);
  await next();
  const page = c.get('page');
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  // 枠の文書は、自分の CSP と埋め込みの許可を持つ。添えたファイルは、何も実行させない CSP を持つ
  if (page === 'frame' || page === 'file') return;
  c.header('Content-Security-Policy', contentPolicy(page, nonce, new URL(c.req.url).origin));
  c.header('X-Frame-Options', 'DENY');
  // `no-referrer` にすると、ブラウザはフォームの POST の Origin を `null` にする
  c.header('Referrer-Policy', 'same-origin');
});

admin.use('*', async (c, next) => {
  if (c.req.method === 'POST' && c.req.header('Origin') !== new URL(c.req.url).origin) {
    return c.html(
      <NoticePage nonce={c.get('nonce')} title="操作を受け付けませんでした">
        画面を開き直して、もう一度操作してください。
      </NoticePage>,
      403,
    );
  }
  return next();
});

admin.use('*', signIn);

const loginPage = (c: Context<AdminEnv>, error: string | null, status: 200 | 401 | 429) =>
  c.html(<LoginPage nonce={c.get('nonce')} error={error} />, status);

admin.get('/login', (c) => loginPage(c, null, 200));

admin.post('/login', async (c) => {
  const { token: given } = await c.req.parseBody();
  const valid = typeof given === 'string' && (await sameSecret(given, c.get('token')));
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const result = await hubOf(c.env).loginAttempt(ip, valid);
  if (result === 'blocked') return loginPage(c, '失敗が続いたため、15 分ほど待ってから試してください。', 429);
  if (result === 'denied') return loginPage(c, 'トークンが違います。', 401);
  await startSession(c, c.get('token'));
  return c.redirect('/admin/chat', 303);
});

// 期限が切れた後でも Cookie を消せるように、ログインの確認より前に置く
admin.post('/logout', (c) => {
  endSession(c);
  return c.redirect('/admin/login', 303);
});

const addMachinePage = async (c: Context<AdminEnv>, error: string | null, status: 200 | 400 | 409) =>
  c.html(
    <OverviewPage
      access={accessRequired(c.env)}
      shell={await shellOf(c)}
      data={await hubOf(c.env).overview(c.get('person'))}
      dialog={{ kind: 'add', error }}
    />,
    status,
  );

admin.get('/', async (c) =>
  c.html(
    <OverviewPage
      access={accessRequired(c.env)}
      shell={await shellOf(c)}
      data={await hubOf(c.env).overview(c.get('person'))}
    />,
  ),
);

admin.get('/machines', (c) => addMachinePage(c, null, 200));

admin.post('/machines', async (c) => {
  const { name } = await c.req.parseBody();
  if (!isName(name)) {
    return addMachinePage(c, '名前は半角の英小文字・数字・_・-（32 文字まで）にしてください。', 400);
  }
  const key = await hubOf(c.env).addMachine(c.get('person'), name);
  if (key === null) return addMachinePage(c, `名前 ${name} は使えません。別の名前にしてください。`, 409);
  // キーを URL に残さないよう、移動せずにこの応答で一度だけ見せる
  return c.html(<KeyPage shell={await shellOf(c)} name={name} machineKey={key} origin={new URL(c.req.url).origin} />);
});

/** プロジェクトの詳細を開いた一覧 */
admin.get('/projects/:machine/:project', async (c) => {
  const { machine, project: name } = c.req.param();
  const data = await hubOf(c.env).overview(c.get('person'));
  const project = data.projects.find((p) => p.address === `${machine}/${name}`);
  if (project === undefined) return notFound(c);
  const usage = await hubOf(c.env).projectUsage(c.get('person'), { machine, project: name });
  if (usage === null) return notFound(c);
  const dialog = { kind: 'project', project, usage } as const;
  return c.html(<OverviewPage access={accessRequired(c.env)} shell={await shellOf(c)} data={data} dialog={dialog} />);
});

/** 端末 1 台の設定を開いた一覧 */
admin.get('/machines/:name', async (c) => {
  const data = await hubOf(c.env).overview(c.get('person'));
  const machine = data.machines.find((m) => m.name === c.req.param('name'));
  if (machine === undefined) return notFound(c);
  const dialog = { kind: 'machine', machine } as const;
  return c.html(<OverviewPage access={accessRequired(c.env)} shell={await shellOf(c)} data={data} dialog={dialog} />);
});

admin.post('/machines/:name/rekey', async (c) => {
  const name = c.req.param('name');
  const key = await hubOf(c.env).reissueKey(c.get('person'), name);
  if (key === null) return notFound(c);
  // 追加のときと同じく、この応答で一度だけ見せる
  const origin = new URL(c.req.url).origin;
  return c.html(<KeyPage shell={await shellOf(c)} name={name} machineKey={key} origin={origin} rekeyed />);
});

admin.post('/machines/:name/rotation', async (c) => {
  const days = Number((await c.req.parseBody()).days);
  if (!isRotateDays(days)) return c.text('間隔が正しくありません', 400);
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setRotateDays(c.get('person'), name, days))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

admin.post('/machines/:name/manage', async (c) => {
  const manage = (await c.req.parseBody()).manage === 'on';
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setManage(c.get('person'), name, manage))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

admin.post('/machines/:name/reach', async (c) => {
  const reach = (await c.req.parseBody()).reach === 'on';
  const name = c.req.param('name');
  if (!(await hubOf(c.env).setReach(c.get('person'), name, reach))) return notFound(c);
  return c.redirect(`/admin/machines/${name}`, 303);
});

admin.get('/machines/:name/revoke', async (c) => {
  const name = c.req.param('name');
  if (!(await hubOf(c.env).mayRevoke(c.get('person'), name))) return notFound(c);
  return c.html(
    <OverviewPage
      access={accessRequired(c.env)}
      shell={await shellOf(c)}
      data={await hubOf(c.env).overview(c.get('person'))}
      dialog={{ kind: 'revoke', name }}
    />,
  );
});

admin.post('/machines/:name/revoke', async (c) => {
  if (!(await hubOf(c.env).revokeMachine(c.get('person'), c.req.param('name')))) return notFound(c);
  return c.redirect('/admin', 303);
});

// 管理者の鍵（F24）。管理者だけ（auth.tsx の一覧にない）
const keyDialog = async (c: Context<AdminEnv>, dialog: OverviewDialog, status: 200 | 400 = 200) =>
  c.html(
    <OverviewPage
      access={accessRequired(c.env)}
      shell={await shellOf(c)}
      data={await hubOf(c.env).overview(c.get('person'))}
      dialog={dialog}
    />,
    status,
  );

admin.get('/admin-keys', (c) => keyDialog(c, { kind: 'add-key', error: null }));

admin.post('/admin-keys', async (c) => {
  const name = nameOf((await c.req.parseBody()).name);
  if (name === null) return keyDialog(c, { kind: 'add-key', error: NAME_ERROR }, 400);
  const key = await hubOf(c.env).createAdminKey(name);
  return c.html(<AdminKeyPage shell={await shellOf(c)} adminKey={key} />);
});

admin.get('/admin-keys/:id', async (c) => {
  const keys = (await hubOf(c.env).overview(c.get('person'))).adminKeys ?? [];
  const adminKey = keys.find((k) => k.id === c.req.param('id'));
  return adminKey === undefined ? notFound(c) : keyDialog(c, { kind: 'remove-key', adminKey });
});

admin.post('/admin-keys/:id/delete', async (c) => {
  await hubOf(c.env).removeAdminKey(c.req.param('id'));
  return c.redirect('/admin', 303);
});

/** 一覧の絞り込み（`?workspace=…&session=…`） */
const scopeOf = (c: Context<AdminEnv>): Scope | null => {
  const workspace = c.req.query('workspace');
  return workspace === undefined ? null : { workspace, session: c.req.query('session') ?? null };
};

admin.get('/messages', async (c) => {
  const scope = scopeOf(c);
  const messages = await hubOf(c.env).latestMessages(c.get('person'), scope);
  if (messages === null) return notFound(c);
  return c.html(<MessagesPage shell={await shellOf(c)} messages={messages} scope={scope} />);
});

admin.get('/messages/:id', async (c) => {
  const message = await hubOf(c.env).shownMessage(c.get('person'), c.req.param('id'));
  if (message === null) return notFound(c);
  return c.html(<MessagePage shell={await shellOf(c)} message={message} />);
});

admin.get('/messages/:id/frame/:n', async (c) => {
  const message = await hubOf(c.env).message(c.get('person'), c.req.param('id'));
  const fence = message === null ? undefined : parseMarkdown(message.body).html[Number(c.req.param('n'))];
  if (fence === undefined) return notFound(c);
  c.set('page', 'frame');
  c.header('Content-Security-Policy', FRAME_CSP);
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-DNS-Prefetch-Control', 'off');
  return c.html(`${FRAME_HEAD}${fence.text}`);
});

admin.post('/messages/:id/delete', async (c) => {
  if (!(await hubOf(c.env).deleteMessage(c.req.param('id')))) return notFound(c);
  return c.redirect('/admin/messages', 303);
});

admin.get('/inbox', async (c) => {
  const scope = scopeOf(c);
  const rows = await hubOf(c.env).inboxPage(c.get('person'), scope);
  if (rows === null) return notFound(c);
  return c.html(<InboxPage shell={await shellOf(c)} rows={rows} scope={scope} />);
});

admin.post('/inbox/:id/cancel', async (c) => {
  if (!(await hubOf(c.env).inboxCancel(c.get('person'), c.req.param('id')))) return notFound(c);
  return c.redirect(`/admin/inbox${new URL(c.req.url).search}`, 303);
});

/** ファイルの一覧。ワークスペースで絞り込むと、共有ファイル（F31）も出す */
async function filesPage(
  c: Context<AdminEnv>,
  scope: Scope | null,
  error: string | null = null,
  status: 200 | 400 | 409 = 200,
) {
  const hub = hubOf(c.env);
  const person = c.get('person');
  const data = await hub.fileList(person, scope);
  if (data === null) return notFound(c);
  let shared = null;
  if (scope !== null) {
    const files = await hub.sharedList(person, scope.workspace);
    if (files === null) return notFound(c);
    const name = c.req.query('history');
    let history = null;
    if (name !== undefined) {
      const versions = await hub.sharedVersions(person, scope.workspace, name);
      if (versions === null) return notFound(c);
      history = { name, versions };
    }
    shared = { files, history, error };
    c.set('page', 'files');
  }
  return c.html(<FilesPage shell={await shellOf(c)} data={data} scope={scope} shared={shared} />, status);
}

admin.get('/files', (c) => filesPage(c, scopeOf(c)));

// 共有ファイルの保存。中身は、先に `/files` に上げてある
admin.post('/shared', async (c) => {
  const scope = scopeOf(c);
  const { name, file, base } = await c.req.parseBody();
  const from = base === '' ? null : Number(base);
  if (
    scope === null ||
    !isFileName(name) ||
    typeof file !== 'string' ||
    (from !== null && !(Number.isSafeInteger(from) && from > 0))
  ) {
    return c.text('指定が正しくありません', 400);
  }
  const result = await hubOf(c.env).saveSharedByPerson(c.get('person'), scope.workspace, name, file, from);
  if (result === null) return notFound(c);
  if ('error' in result) return filesPage(c, scope, `${name}：${result.error}`, result.conflict ? 409 : 400);
  return c.redirect(`/admin/files${scopeQuery(scope)}`, 303);
});

admin.post('/shared/delete', async (c) => {
  const scope = scopeOf(c);
  const { name } = await c.req.parseBody();
  if (scope === null || typeof name !== 'string') return notFound(c);
  if (!(await hubOf(c.env).deleteShared(c.get('person'), scope.workspace, name))) return notFound(c);
  return c.redirect(`/admin/files${scopeQuery(scope)}`, 303);
});

// 本文がファイルそのもの（multipart にすると、Worker が全部を溜める）。ログインと Origin の確認は手前で済んでいる
admin.post('/files', (c) => receiveFile(c.env, c.req.raw, OWNER_ADDRESS, c.get('person')));

admin.get('/files/:id', async (c) => {
  if (!(await hubOf(c.env).mayDownload(c.get('person'), c.req.param('id')))) return notFound(c);
  c.set('page', 'file');
  return serveFile(c.env, c.req.raw, c.req.param('id'));
});

admin.post('/files/:id/delete', async (c) => {
  if (!(await hubOf(c.env).deleteFile(c.req.param('id')))) return notFound(c);
  // 絞り込んでいた一覧に戻る
  return c.redirect(`/admin/files${new URL(c.req.url).search}`, 303);
});

admin.route('/chat', chat);
admin.route('/', people);
admin.route('/artifacts', artifactPages);

admin.all('*', notFound);
