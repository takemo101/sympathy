// 参加者の一覧と操作、モデルと思考の深さの欄
import { SlidersHorizontal, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Dot, Muted, ToneBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AgentOptions, Choice } from '../../../../../shared/protocol.ts';
import { LINK } from '../../../format.ts';
import type { ChatMember } from '../../../hub-types.ts';
import { Avatar, projectOf } from './avatar.tsx';

const TONE = { ok: 'text-success', warn: 'text-warning', bad: 'text-destructive', off: 'text-muted-foreground' };

const Member = ({ member, padded }: { member: ChatMember; padded: boolean }) => {
  const link = LINK[member.link];
  return (
    <li className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1', padded && 'px-4 py-3')}>
      <span className="relative shrink-0">
        <Avatar seed={member.address} name={projectOf(member.address)} className="size-7 text-xs" />
        <span
          className={cn(
            'absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-sidebar bg-sidebar',
            padded && 'border-card bg-card',
          )}
        >
          <Dot tone={member.busy ? 'warn' : link.tone} />
        </span>
      </span>
      <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{member.address}</span>
      <small className={TONE[member.busy ? 'warn' : link.tone]}>
        {member.busy ? `${link.label}・処理中` : link.label}
      </small>
      {member.rules.readOnly && <ToneBadge tone="off">読み取りのみ</ToneBadge>}
      {!member.rules.attach && <ToneBadge tone="off">添付不可</ToneBadge>}
      {member.rules.role !== '' && (
        <small className="w-full whitespace-pre-line text-muted-foreground">{member.rules.role}</small>
      )}
      {member.error !== null && <small className="w-full text-destructive">直近の失敗：{member.error}</small>}
    </li>
  );
};

/** `bordered` は、本文の中の枠つきの一覧（右のパネルでは枠なし） */
export const Members = ({ members, bordered = false }: { members: readonly ChatMember[]; bordered?: boolean }) => (
  <ul className={cn('flex flex-col', bordered ? 'divide-y rounded-xl border' : 'gap-2')} aria-label="参加者の状態">
    {members.length === 0 ? (
      <li className={cn('text-muted-foreground', bordered && 'px-4 py-3')}>参加者がいません。</li>
    ) : (
      members.map((member) => <Member key={member.address} member={member} padded={bordered} />)
    )}
  </ul>
);

/** 参加者の節の操作。パネルとワークスペースの画面で同じ */
export const MemberActions = ({
  members,
  open,
}: {
  members: readonly ChatMember[];
  open: (modal: 'members' | 'rules') => void;
}) => (
  <div className="flex flex-wrap gap-2">
    <Button variant="outline" size="sm" onClick={() => open('members')}>
      <Users />
      参加者
    </Button>
    {members.length > 0 && (
      <Button variant="outline" size="sm" onClick={() => open('rules')}>
        <SlidersHorizontal />
        エージェント設定
      </Button>
    )}
  </div>
);

/** モデルか思考の深さを選ぶ欄。選択肢は、端末のエージェントが出したもの */
const Choose = ({
  name,
  label,
  value,
  choices,
  fallback,
}: {
  name: string;
  label: string;
  value: string;
  choices: readonly Choice[];
  /** 指定しないときの表示 */
  fallback: string;
}) => {
  const [chosen, setChosen] = useState(value);
  // 保存した値が変わったら、合わせる
  useEffect(() => setChosen(value), [value]);
  return (
    <label className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2 text-xs text-muted-foreground">
      <span>{label}</span>
      <select
        name={name}
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
        className="h-8 w-full min-w-0 truncate rounded-lg border bg-background px-2 text-xs text-foreground hover:border-foreground/30 disabled:opacity-50"
      >
        <option value="">{fallback}</option>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.name}
          </option>
        ))}
        {value !== '' && !choices.some((choice) => choice.value === value) && (
          <option value={value}>{value}（いまは選べません）</option>
        )}
      </select>
    </label>
  );
};

export const ModelChoices = ({
  address,
  options,
  model,
  effort,
  fallback,
}: {
  address: string;
  options: AgentOptions | undefined;
  model: string;
  effort: string;
  fallback: { model: string; effort: string };
}) =>
  options === undefined && model === '' && effort === '' ? (
    <Muted>端末が接続すると、モデルを選べます。</Muted>
  ) : (
    <div className="grid gap-1.5">
      <Choose
        name={`model:${address}`}
        label="モデル"
        value={model}
        choices={options?.models ?? []}
        fallback={fallback.model}
      />
      <Choose
        name={`effort:${address}`}
        label="思考の深さ"
        value={effort}
        choices={options?.efforts ?? []}
        fallback={fallback.effort}
      />
    </div>
  );
