// 招待と人の管理の値と操作
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';

export const people = new Hono<AdminEnv>();
