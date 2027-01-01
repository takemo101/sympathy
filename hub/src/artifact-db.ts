// アーティファクトの表（F22）：アプリとエージェントが使う、項目のある記録。SQL は直接使わせない。
// 要求は非信頼の JSON なので、ここで形を確かめる
import { LIMITS } from '../../shared/protocol.ts';

const COLLECTION = /^[a-z][a-z0-9_-]{0,31}$/;
/** 検索と並べ替えに使える項目名。JSON の経路に入れるので、区切りの文字は許さない */
const FIELD = /^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u;
const PAGE = 500;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS artifact_records (
    artifact TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (artifact, collection, id)
  );
`;

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

export type DbResult =
  /** `changed` なら、開いている画面に知らせる */
  { readonly value: unknown; readonly changed: boolean } | { readonly error: string };

const fail = (error: string): DbResult => ({ error });

export class ArtifactDb {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(SCHEMA);
  }

  /** 全部のアーティファクトの記録の大きさ（バイト） */
  used(artifact: string | null = null): number {
    return this.sql
      .exec<{ n: number }>(
        'SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) AS n FROM artifact_records WHERE ? IS NULL OR artifact = ?',
        artifact,
        artifact,
      )
      .one().n;
  }

  remove(artifact: string): void {
    this.sql.exec('DELETE FROM artifact_records WHERE artifact = ?', artifact);
  }

  /** `request` は `{op, collection, id?, data?, where?, sort?, desc?, limit?, offset?}`。`room` は書き足せる残り（書くときだけ数える） */
  run(artifact: string, request: unknown, room: () => number): DbResult {
    if (!isFields(request) || typeof request.collection !== 'string' || !COLLECTION.test(request.collection)) {
      return fail('表の名前は、英小文字で始め、英小文字・数字・_・- の 32 文字までです');
    }
    const { op, collection, id, data } = request;
    if (op === 'list') return this.list(artifact, collection, request);
    if (op === 'add') return this.write(artifact, collection, crypto.randomUUID(), data, null, room);
    if (typeof id !== 'string' || id === '') return fail('id がありません');
    const row = this.get(artifact, collection, id);
    if (op === 'get') return { value: row === null ? null : { ...row, id }, changed: false };
    if (op === 'remove') {
      this.sql.exec(
        'DELETE FROM artifact_records WHERE artifact = ? AND collection = ? AND id = ?',
        artifact,
        collection,
        id,
      );
      return { value: row !== null, changed: row !== null };
    }
    if (op !== 'update') return fail('op は list・get・add・update・remove です');
    if (row === null) return fail('その id の記録はありません');
    return this.write(artifact, collection, id, data, row, room);
  }

  private get(artifact: string, collection: string, id: string): Fields | null {
    const rows = this.sql.exec<{ data: string }>(
      'SELECT data FROM artifact_records WHERE artifact = ? AND collection = ? AND id = ?',
      artifact,
      collection,
      id,
    );
    const found = rows.toArray()[0];
    // このハブが書いた JSON のオブジェクトなので、読み直さずに使う
    return found === undefined ? null : (JSON.parse(found.data) as Fields);
  }

  /** 追加か、`before` への上書き（指定した項目だけ） */
  private write(
    artifact: string,
    collection: string,
    id: string,
    data: unknown,
    before: Fields | null,
    room: () => number,
  ): DbResult {
    if (!isFields(data)) return fail('data はオブジェクトにしてください');
    const { id: _, ...given } = data;
    const record = { ...before, ...given };
    const text = JSON.stringify(record);
    const size = new TextEncoder().encode(text).length;
    if (size > LIMITS.record) return fail(`1 件は ${LIMITS.record / 1000}KB までです`);
    const count = this.sql
      .exec<{ n: number }>('SELECT COUNT(*) AS n FROM artifact_records WHERE artifact = ?', artifact)
      .one().n;
    if (before === null && count >= LIMITS.records) return fail(`記録は ${LIMITS.records} 件までです`);
    if (size > room()) return fail('保管がいっぱいです。不要な記録を消してください');
    this.sql.exec(
      `INSERT INTO artifact_records (artifact, collection, id, data) VALUES (?, ?, ?, ?)
       ON CONFLICT (artifact, collection, id) DO UPDATE SET data = excluded.data`,
      artifact,
      collection,
      id,
      text,
    );
    return { value: { ...record, id }, changed: true };
  }

  /** `where` は項目が一致するもの。`sort` を省くと、追加した順 */
  private list(artifact: string, collection: string, request: Fields): DbResult {
    const { where = {}, sort, desc, limit = 100, offset = 0 } = request;
    if (!isFields(where)) return fail('where はオブジェクトにしてください');
    const conditions = ['artifact = ?', 'collection = ?'];
    const values: (string | number)[] = [artifact, collection];
    for (const [field, value] of Object.entries(where).slice(0, 10)) {
      if (!FIELD.test(field)) return fail(`検索に使えない項目名です：${field}`);
      const path = `$."${field}"`;
      if (typeof value === 'boolean' || value === null) {
        conditions.push(value === null ? 'json_extract(data, ?) IS NULL' : 'json_type(data, ?) = ?');
        values.push(path, ...(value === null ? [] : [String(value)]));
      } else if (typeof value === 'string' || typeof value === 'number') {
        conditions.push('json_extract(data, ?) = ?');
        values.push(path, value);
      } else return fail('where の値は、文字・数・真偽・null です');
    }
    let order = 'rowid';
    if (sort !== undefined) {
      if (typeof sort !== 'string' || !FIELD.test(sort)) return fail('sort は項目名にしてください');
      order = `json_extract(data, ?) ${desc === true ? 'DESC' : 'ASC'}, rowid`;
      values.push(`$."${sort}"`);
    }
    if (typeof limit !== 'number' || typeof offset !== 'number') return fail('limit と offset は数にしてください');
    const rows = this.sql
      .exec<{ id: string; data: string }>(
        `SELECT id, data FROM artifact_records WHERE ${conditions.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
        ...values,
        Math.max(1, Math.min(PAGE, Math.trunc(limit))),
        Math.max(0, Math.trunc(offset)),
      )
      .toArray();
    if (rows.reduce((n, r) => n + r.data.length, 0) > LIMITS.listed) {
      return fail('一覧が大きすぎます。limit を小さくしてください');
    }
    return { value: rows.map((r) => ({ ...(JSON.parse(r.data) as Fields), id: r.id })), changed: false };
  }
}
