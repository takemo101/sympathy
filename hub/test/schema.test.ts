// 配備済みのハブを更新しても、保存データの表が壊れないことを確かめる（`sympathy deploy` も配備の前に実行する）。
// 表は `CREATE TABLE IF NOT EXISTS` で作るので、定義に列を足しても、データのあるハブには足されない。
// `schema-v1.sql` は、配備した版の表。列を足すときは、保存するクラスで `ALTER TABLE` も行う
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createStores } from '../src/stores.ts';

const DEPLOYED = String(readFileSync(`${import.meta.dirname}/schema-v1.sql`, 'utf8'));

/** ハブの起動と同じく、全部の表を用意する */
function prepare(db: DatabaseSync): void {
  createStores({
    exec: (query: string) => {
      db.exec(query);
    },
  } as unknown as SqlStorage);
}

/** 表ごとの列（名前・型・制約・既定値・主キー）と、索引（一意かどうか・列・条件） */
function shape(db: DatabaseSync): Record<string, string[]> {
  const rows = (query: string) => db.prepare(query).all();
  const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  return Object.fromEntries(
    tables.map(({ name }) => {
      const table = String(name);
      const columns = rows(`PRAGMA table_info(${table})`).map((c) =>
        [c.name, c.type, c.notnull, c.dflt_value, c.pk].join(' '),
      );
      const indexes = rows(`PRAGMA index_list(${table})`).map((i) => {
        const on = rows(`PRAGMA index_info(${String(i.name)})`).map((c) => c.name);
        const where = rows(`SELECT sql FROM sqlite_master WHERE name = '${String(i.name)}'`)[0]?.sql ?? '';
        return `index unique=${String(i.unique)} (${on.join(',')}) ${String(where).replace(/\s+/g, ' ')}`;
      });
      return [table, [...columns, ...indexes].sort()];
    }),
  );
}

describe('保存データの表', () => {
  const fresh = new DatabaseSync(':memory:');
  prepare(fresh);

  it('配備した版から更新すると、新しく入れたのと同じ列と索引になる', () => {
    const upgraded = new DatabaseSync(':memory:');
    upgraded.exec(DEPLOYED);
    prepare(upgraded);
    expect(shape(upgraded)).toEqual(shape(fresh));
  });

  it('共有ファイルを読める前に出した通信の許可は、引き継がない', () => {
    const upgraded = new DatabaseSync(':memory:');
    upgraded.exec(DEPLOYED);
    upgraded.exec("INSERT INTO artifact_network (artifact, version) VALUES ('a1', 1)");
    prepare(upgraded);
    expect(upgraded.prepare('SELECT * FROM artifact_allowed').all()).toEqual([]);
  });

  it('新しい表は、schema-v1.sql にも足してある（次の更新で確かめられるように）', () => {
    const deployed = new DatabaseSync(':memory:');
    deployed.exec(DEPLOYED);
    expect(Object.keys(shape(fresh)).filter((table) => !(table in shape(deployed)))).toEqual([]);
  });
});
