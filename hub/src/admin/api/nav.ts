import { Hono } from 'hono';
import { multiUser } from '../../access.ts';
import type { NavData } from '../../api/nav.ts';
import { hubOf } from '../../env.ts';
import { ADMIN } from '../../people.ts';
import type { AdminEnv } from '../common.tsx';

export const nav = new Hono<AdminEnv>();

nav.get('/nav', async (c) => {
  const person = c.get('person');
  const viewer = { admin: person === ADMIN, team: multiUser(c.env), email: c.get('email') };
  return c.json({ nav: await hubOf(c.env).nav(person), viewer } satisfies NavData);
});
