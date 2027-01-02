// 履歴・メッセージ・受信箱の値と操作
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';

export const messages = new Hono<AdminEnv>();
