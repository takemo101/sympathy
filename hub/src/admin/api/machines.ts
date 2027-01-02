// 端末の一覧・詳細と管理者の鍵の値と操作
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';

export const machines = new Hono<AdminEnv>();
