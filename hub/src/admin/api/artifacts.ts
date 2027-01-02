// アーティファクトの値と操作
import { Hono } from 'hono';
import type { AdminEnv } from '../common.tsx';

export const artifacts = new Hono<AdminEnv>();
