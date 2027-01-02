import { BASE } from './styles/base.ts';
import { CHAT } from './styles/chat.ts';
import { COMPOSE } from './styles/compose.ts';
import { MARKDOWN } from './styles/markdown.ts';
import { PAGE } from './styles/page.ts';
import { RESPONSIVE } from './styles/responsive.ts';
import { SHELL } from './styles/shell.ts';
import { VIEWER } from './styles/viewer.ts';

/**
 * 管理画面の全部の見た目。外部の読み込みはしない（書体も OS のもの）。
 * 後の規則が前を上書きするので、並びを変えない
 */
export const STYLE = BASE + SHELL + PAGE + CHAT + MARKDOWN + COMPOSE + RESPONSIVE + VIEWER;
