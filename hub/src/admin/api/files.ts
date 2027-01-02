// ファイルと共有ファイルの値と操作
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';

export const files = new Hono<AdminEnv>();
