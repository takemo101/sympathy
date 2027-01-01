// エージェントが ACP の configOptions で出す、モデルと思考の深さ（F17）

import type { Choice } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { field, listField, textField } from '../json.ts';

export interface Option {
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
export function readOptions(opened: unknown): ModelOptions | null {
  const configs = listField(opened, 'configOptions');
  if (field(opened, 'configOptions') === undefined) return null;
  return { model: optionOf(configs, 'model'), effort: optionOf(configs, 'thought_level') };
}
