// 開いた会話の設定：確認を求めるモード（F9）と、ACP の configOptions で出るモデル・思考の深さ（F17）

import type { Choice } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { field, listField, textField } from '../json.ts';
import { type AcpConnection, AcpRemote, START_MS } from './connection.ts';
import { AgentProblem } from './launch.ts';
import type { AgentProfile } from './profiles.ts';
import type { SessionSpec } from './session.ts';

interface Option {
  /** `session/set_config_option` の configId */
  readonly id: string;
  readonly current: string;
  readonly choices: Choice[];
}

export interface ModelOptions {
  readonly model: Option | null;
  readonly effort: Option | null;
}

/** 選択肢は、まとまり（`options` を持つ項目）のことがある */
function choicesOf(raw: unknown, out: Choice[]): Choice[] {
  for (const item of listField(raw, 'options')) {
    if (listField(item, 'options').length > 0) {
      choicesOf(item, out);
      continue;
    }
    const value = textField(item, 'value');
    // ハブに渡せる長さと数に収まるものだけ
    if (value === '' || value.length > LIMITS.choice || out.length >= LIMITS.choices) continue;
    out.push({ value, name: (textField(item, 'name') || value).slice(0, LIMITS.choice) });
  }
  return out;
}

function optionOf(configs: readonly unknown[], category: string): Option | null {
  const found = configs.find((c) => textField(c, 'category') === category);
  if (found === undefined) return null;
  const id = textField(found, 'id');
  const choices = choicesOf(found, []);
  return id === '' || choices.length === 0 ? null : { id, current: textField(found, 'currentValue'), choices };
}

/** `session/new`・`resume`・`set_config_option` の応えから読む。configOptions がなければ null */
function readOptions(opened: unknown): ModelOptions | null {
  const configs = listField(opened, 'configOptions');
  if (field(opened, 'configOptions') === undefined) return null;
  return { model: optionOf(configs, 'model'), effort: optionOf(configs, 'thought_level') };
}

/** 書く前に聞いてくるモードにする。できなければ動かさない（モードの無いものは、そのまま） */
export async function setMode(
  connection: AcpConnection,
  profile: AgentProfile,
  sessionId: string,
  opened: unknown,
): Promise<void> {
  const mode = profile.mode;
  if (mode === null) return;
  const modes = listField(field(opened, 'modes'), 'availableModes').map((m) => textField(m, 'id'));
  const config = listField(opened, 'configOptions').find(
    (o) => textField(o, 'category') === 'mode' || textField(o, 'id') === 'mode',
  );
  if (modes.includes(mode) || config === undefined) {
    try {
      await connection.request('session/set_mode', { sessionId, modeId: mode }, START_MS);
      return;
    } catch (e) {
      if (!(e instanceof AcpRemote)) throw e;
      // 設定の形で試す
    }
  }
  if (config !== undefined) {
    try {
      const params = { sessionId, configId: textField(config, 'id'), value: mode };
      await connection.request('session/set_config_option', params, START_MS);
      return;
    } catch (e) {
      if (!(e instanceof AcpRemote)) throw e;
    }
  }
  throw new AgentProblem(`${profile.label} を、確認を求めるモード（${mode}）にできないので、動かしません`);
}

/** モデル、次に思考の深さの順（モデルで、選べる深さが変わる） */
export async function chooseOptions(
  connection: AcpConnection,
  spec: SessionSpec,
  sessionId: string,
  opened: unknown,
  resumed: boolean,
): Promise<void> {
  const { label } = spec.profile;
  let options = readOptions(opened);
  if (options !== null) spec.onOptions(options, !resumed);
  const set = async (kind: 'model' | 'effort', name: string): Promise<void> => {
    const chosen = spec[kind];
    // 指定をやめたら、続きの会話は既定に戻す
    const wanted = chosen || (resumed ? spec.defaults[kind] : '');
    if (wanted === '') return;
    const option: Option | null = options?.[kind] ?? null;
    if (option === null || !option.choices.some((c) => c.value === wanted)) {
      if (chosen === '') return;
      throw new AgentProblem(`指定の${name}（${chosen}）は、${label} で選べません。設定を直してください`);
    }
    if (option.current === wanted) return;
    let result: unknown;
    try {
      const params = { sessionId, configId: option.id, value: wanted };
      result = await connection.request('session/set_config_option', params, START_MS);
    } catch (e) {
      if (!(e instanceof AcpRemote)) throw e;
      throw new AgentProblem(`${label} が${name}（${wanted}）の指定を受け付けません`);
    }
    options = readOptions(result) ?? options;
  };
  await set('model', 'モデル');
  await set('effort', '思考の深さ');
}
