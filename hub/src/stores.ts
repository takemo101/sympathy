// ハブの保管の一式。ハブの起動と、表の更新の確かめ（hub/test/schema.test.ts）が、同じものを使う
import { AdminKeys } from './admin-keys.ts';
import { ArtifactDb } from './artifact-db.ts';
import { ArtifactStore } from './artifacts.ts';
import { ChatStore } from './chat.ts';
import { FileStore } from './files.ts';
import { PeopleStore } from './people.ts';
import { SharedStore } from './shared-files.ts';
import { LoginStore } from './store-login.ts';
import { MachineStore } from './store-machines.ts';
import { MessageStore } from './store-messages.ts';

/** 保管を 1 つずつ作る。表は、それぞれが読み書きの前に用意する */
export function createStores(sql: SqlStorage) {
  const records = new ArtifactDb(sql);
  return {
    loginStore: new LoginStore(sql),
    machineStore: new MachineStore(sql),
    messageStore: new MessageStore(sql),
    chatStore: new ChatStore(sql),
    fileStore: new FileStore(sql),
    sharedStore: new SharedStore(sql),
    peopleStore: new PeopleStore(sql),
    artifactStore: new ArtifactStore(sql, records),
    records,
    adminKeys: new AdminKeys(sql),
  };
}
