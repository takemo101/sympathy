// `/admin/api`：画面の値（GET）と操作（POST）。ログイン・経路の許可・Origin の確認は、`admin` がこの手前で行う
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';
import { artifacts } from './artifacts.ts';
import { chat } from './chat.ts';
import { files } from './files.ts';
import { machines } from './machines.ts';
import { messages } from './messages.ts';
import { nav } from './nav.ts';
import { people } from './people.ts';
import { missing } from './respond.ts';

export const api = new Hono<AdminEnv>();

for (const routes of [nav, chat, machines, messages, files, artifacts, people]) api.route('/', routes);

api.all('*', missing);
