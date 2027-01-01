// 配達のコマンド：状況・宛先・依頼の送信・送受信の記録。

import { readFileSync } from 'node:fs';
import { LIMITS, utf8Length } from '../../shared/protocol.ts';
import { only, parseArgs, takeAll } from './cli-args.ts';
import { daemonCall, waitReply } from './cli-client.ts';
import { attachmentsOf } from './cli-inbox.ts';
import { homeDir } from './files.ts';
import { field, listField, textField } from './json.ts';
import { peerLine, visible } from './lines.ts';
import { readRecords } from './store.ts';

export async function status(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const state = await daemonCall()('GET', '/status', {});
  const connection =
    field(state, 'connected') === true ? `接続中（${textField(state, 'machine')}）` : '接続していません';
  console.log(`ハブ: ${textField(state, 'hub')} ${connection}`);
  for (const p of listField(state, 'projects')) {
    const running = textField(p, 'running');
    const error = textField(p, 'error');
    console.log(
      `${textField(p, 'name')}\t${textField(p, 'agent')}\t${textField(p, 'access')}\t` +
        `${running === '' ? '待機' : `処理中 ${running}`}\t待ち ${String(field(p, 'queued'))}` +
        `${error === '' ? '' : `\t直近の失敗: ${error}`}`,
    );
  }
}

export async function peers(args: readonly string[]): Promise<void> {
  only(parseArgs(args, [], []), 0);
  const result = await daemonCall()('GET', '/peers', {});
  for (const p of listField(result, 'peers')) console.log(peerLine(p));
}

export async function send(args: readonly string[]): Promise<void> {
  const attached = takeAll(args, '--file');
  const options = parseArgs(attached.rest, ['--timeout', '--session'], ['--wait', '--later']);
  const [to = '', text = ''] = only(options, 2);
  const body = text === '-' ? readFileSync(0, 'utf8') : text;
  if (utf8Length(body) > LIMITS.body) throw new Error('本文は 16KB までです');
  const seconds = Number(options.values.get('--timeout') ?? '600');
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400)
    throw new Error('--timeout は 1〜86400 の秒数にしてください');
  const wait = options.values.has('--wait');
  const later = options.values.has('--later');
  if (wait && later) throw new Error('--later の返事は、取り出されてから届きます。--wait は付けられません');
  const deadline = Date.now() + seconds * 1000;
  const call = daemonCall();
  // 受け口は少し長く残す：期限ちょうどの返信を取りこぼさない
  const session = options.values.get('--session') ?? '';
  const sent = await call('POST', '/send', {
    to,
    body,
    session,
    later,
    ...attachmentsOf(attached.values),
    waitMs: wait ? seconds * 1000 + 10_000 : 0,
  });
  const id = textField(sent, 'id');
  if (!wait) {
    console.log(id);
    return;
  }
  const reply = await waitReply(call, id, deadline);
  if (reply === null)
    throw new Error(`返信を待ちきれませんでした（依頼は送ってあります。id: ${id}。あとで sympathy log）`);
  // 端末に出すときは、他の PC から来た制御文字で端末を操作させない
  const raw = textField(reply, 'body');
  const answer = process.stdout.isTTY === true ? visible(raw) : raw;
  if (field(reply, 'ok') !== true) throw new Error(`${textField(reply, 'from')} は失敗しました：\n${answer}`);
  console.log(answer);
}

export function showLog(args: readonly string[]): void {
  const options = parseArgs(args, ['-n'], []);
  only(options, 0);
  const count = Number(options.values.get('-n') ?? '20');
  if (!Number.isInteger(count) || count <= 0) throw new Error('-n は 1 以上の整数にしてください');
  const arrows: Record<string, string> = { recv: '受信', send: '送信', done: '完了' };
  for (const entry of readRecords(homeDir(), count)) {
    const event = textField(entry, 'event');
    const failed = field(entry, 'ok') === false ? '（失敗）' : '';
    const kind = textField(entry, 'kind') === 'reply' ? '返信' : '依頼';
    console.log(
      `${textField(entry, 'at')} ${arrows[event] ?? event} ${kind}${failed} ` +
        `${textField(entry, 'from')} → ${textField(entry, 'to')} ${textField(entry, 'id')}`,
    );
    const body = textField(entry, 'body');
    // 他の PC から来た文字で、端末を操作させない
    if (body !== '') console.log(`  ${visible(body).replace(/\n/g, '\n  ')}`);
    for (const name of listField(entry, 'files')) if (typeof name === 'string') console.log(`  添付：${visible(name)}`);
  }
}
