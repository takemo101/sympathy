// 上限（protocol.ts の LIMITS）を、人とエージェントに見せる表記と断りの文にする（ハブと常駐で共通）。
// 数字や割り算を使う所に直接書くと、上限を変えたときに食い違う。

import { LIMITS } from './protocol.ts';

export const BODY_SIZE = `${String(LIMITS.body / 1024)}KB`;
export const FILE_SIZE = `${String(LIMITS.file / 1024 / 1024)}MB`;
export const ARTIFACT_SIZE = `${String(LIMITS.artifact / 1_000_000)}MB`;
export const RECORD_SIZE = `${String(LIMITS.record / 1000)}KB`;
export const STORAGE_SIZE = `${String(LIMITS.storage / 1e9)}GB`;

export const BODY_TOO_LARGE = `本文は ${BODY_SIZE} までです`;
export const FILE_TOO_LARGE = `1 ファイルは ${FILE_SIZE} までです`;
export const ARTIFACT_TOO_LARGE = `HTML は ${ARTIFACT_SIZE} までです`;
