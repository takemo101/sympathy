// ハブの部品の組み立て：保管と在席を 1 つずつ作り、部品どうしの依存の向きをここで決める。
// 各部品が使うものは、それぞれの `Deps` が持つ
import { HubArtifacts } from './hub-artifacts.ts';
import { HubConnections } from './hub-connections.ts';
import { HubDelivery } from './hub-delivery.ts';
import { HubFiles } from './hub-files.ts';
import { HubInbox } from './hub-inbox.ts';
import { HubMachines } from './hub-machines.ts';
import { HubPeople } from './hub-people.ts';
import { HubScreens } from './hub-screens.ts';
import { HubSending } from './hub-sending.ts';
import { HubShared } from './hub-shared.ts';
import { HubVisibility } from './hub-visibility.ts';
import { HubWorkspaces } from './hub-workspaces.ts';
import { Presence } from './presence.ts';
import { createStores } from './stores.ts';

export function createParts(ctx: DurableObjectState, bucket: R2Bucket) {
  const stores = createStores(ctx.storage.sql);
  const visibility = new HubVisibility(stores);
  const connections = new HubConnections({ ctx, machineStore: stores.machineStore });
  const base = { ...stores, visibility, connections };
  const files = new HubFiles({ ...base, storage: ctx.storage, bucket });
  const shared = new HubShared({ ...base, files });
  const delivery = new HubDelivery({ ...base, files, shared });
  const sending = new HubSending({ ...base, files, shared, delivery });
  const machines = new HubMachines({ ...base, delivery });
  const workspaces = new HubWorkspaces({ ...base, files, delivery });
  const people = new HubPeople({ ...base, delivery, machines });
  const artifacts = new HubArtifacts({ ...base, presence: new Presence(), workspaces, sending });
  const inbox = new HubInbox({ ...base, files, delivery });
  const screens = new HubScreens({ ...base, files });
  return { ...base, files, shared, delivery, sending, machines, workspaces, people, artifacts, inbox, screens };
}
