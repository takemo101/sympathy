// 招待した人も使うハブ（F20）のテストで使う、人ごとのブラウザと端末の用意
import { KEY_PREFIX, SUBPROTOCOL } from '../../shared/protocol.ts';
import { startFakeAccess } from './fake-access.ts';
import { ADMIN_TOKEN, TestHub } from './support.ts';

export const OWNER = 'owner@example.com';
export const AUDIENCE = 'aud-of-the-screen';

export type Access = Awaited<ReturnType<typeof startFakeAccess>>;
type Form = Record<string, string> | [string, string][];

/** Access を通すハブと、その偽の Access */
export async function startTeamHub(): Promise<{ access: Access; hub: TestHub }> {
  const access = await startFakeAccess();
  const hub = await TestHub.start(ADMIN_TOKEN, {
    ACCESS_TEAM_DOMAIN: access.team,
    ACCESS_USER_AUD: AUDIENCE,
    ADMIN_EMAIL: OWNER,
  });
  return { access, hub };
}

export const text = async (response: Promise<Response>) => (await response).text();
export const status = async (response: Promise<Response>) => (await response).status;

export const idOf = (path: string): string => path.split('/').at(-1) ?? '';

export const linkOf = (page: string): string => /\/admin\/invite\/[A-Za-z0-9_-]+/.exec(page)?.[0] ?? '';

/** `hub` と `access` はテストのファイルが起こすので、呼ぶたびに取る */
export function teamHelpers(hub: () => TestHub, access: () => Access) {
  /** その人のブラウザ */
  const as = (email: string) => (path: string, form?: Form) =>
    fetch(`${hub().origin}${path}`, {
      redirect: 'manual',
      method: form === undefined ? 'GET' : 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': access().token({ aud: [AUDIENCE], email }),
        ...(form === undefined ? {} : { Origin: hub().origin }),
      },
      ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
    });

  const admin = as(OWNER);

  /** その人の端末を足して、つなぐ */
  async function machine(email: string, name: string, ...projects: string[]) {
    const issued = (await (await as(email)('/admin/api/machines', { name })).json()) as { key?: string };
    const key = issued.key ?? '';
    const client = hub().connect([SUBPROTOCOL, `${KEY_PREFIX}${key}`]);
    await client.opened;
    await client.register(projects);
    return { name, key, client };
  }

  async function workspace(name: string): Promise<string> {
    return ((await (await admin('/admin/api/chat', { name })).json()) as { to?: string }).to ?? '';
  }

  return { as, admin, machine, workspace };
}
