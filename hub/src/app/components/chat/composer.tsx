// 入力欄：宛先・`@` と `#` の候補・添付・書きかけの控え・送信
import { AtSign, Paperclip, Send } from 'lucide-react';
import {
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ErrorAlert } from '@/components/common';
import { Button } from '@/components/ui/button';
import { post } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { TOO_LARGE, UPLOAD_FAILED, uploadFile } from '@/lib/upload';
import { cn } from '@/lib/utils';
import { FILE_SIZE } from '../../../../../shared/limit-text.ts';
import { mentionsIn, sharedRefsIn, withoutSharedRef } from '../../../../../shared/mention.ts';
import { LIMITS } from '../../../../../shared/protocol.ts';
import { formatSize, LINK } from '../../../format.ts';
import type { ChatMember, SharedFile } from '../../../hub-types.ts';
import { apiPath } from './api-path.ts';
import { typingMention, typingShared } from './mention.ts';
import { type Draft, type Recipients, restoreRecipients, syncMentions, toggleRecipient } from './recipients.ts';

export interface ComposerHandle {
  /** 本文の末尾に `#名前` を足す（もう指していれば、そのまま） */
  insert(name: string): void;
}

/** 添えるファイル。`id` があれば、上げ終えている */
interface Attached {
  readonly key: number;
  readonly file: File;
  readonly id?: string;
}

interface Candidate {
  /** 本文に入れる文字（`@宛先` か `#名前`） */
  readonly text: string;
  readonly title: string;
  readonly note: string;
  readonly detail: string;
  /** 宛先の状態（共有ファイルにはない） */
  readonly state?: string;
}

/** 打ちかけの `@` か `#` の位置と、その候補 */
interface Suggestion {
  readonly start: number;
  readonly found: readonly Candidate[];
}

const stateOf = (member: ChatMember): string => (member.busy && member.link !== 'stale' ? 'busy' : member.link);

const stateLabel = (state: string): string =>
  state === 'busy' ? '処理中' : (LINK[state as keyof typeof LINK]?.label ?? state);

const STATE_COLOR: Record<string, string> = {
  online: 'text-success',
  busy: 'text-warning',
  stale: 'text-warning',
};

const StateDot = ({ state }: { state: string }) => (
  <i
    aria-hidden="true"
    data-state={state}
    className={cn('size-2 shrink-0 rounded-full bg-current', STATE_COLOR[state] ?? 'text-muted-foreground')}
  />
);

function suggestionAt(
  text: string,
  caret: number,
  members: readonly ChatMember[],
  shared: readonly SharedFile[],
): Suggestion | null {
  const mention = typingMention(text, caret);
  if (mention !== null) {
    const found = members.filter((m) => m.address.includes(mention.query));
    // 打ち終えた名前だけが残ったら、候補はいらない
    if (found.length === 0 || (found.length === 1 && found[0]?.address === mention.query)) return null;
    return {
      start: mention.start,
      found: found.map((m) => ({
        text: `@${m.address}`,
        title: m.address,
        note: stateLabel(stateOf(m)),
        detail: m.rules.role.split('\n')[0] || m.description,
        state: stateOf(m),
      })),
    };
  }
  const typing = typingShared(
    text,
    caret,
    shared.map((f) => f.name),
  );
  if (typing === null || (typing.found.length === 1 && typing.found[0]?.toLowerCase() === typing.query)) return null;
  const matched = new Set(typing.found);
  return {
    start: typing.start,
    found: shared
      .filter((f) => matched.has(f.name))
      .map((f) => ({ text: `#${f.name}`, title: f.name, note: `版 ${f.version}`, detail: formatSize(f.size) })),
  };
}

const chip =
  'flex max-w-full min-w-0 items-center gap-2 rounded-full border bg-background px-3 py-1 [overflow-wrap:anywhere]';

const Remove = ({ name, disabled, onClick }: { name: string; disabled?: boolean; onClick: () => void }) => (
  <button
    type="button"
    className="-mr-1 px-1 text-base leading-none text-muted-foreground hover:text-foreground"
    aria-label={`${name} を外す`}
    disabled={disabled}
    onClick={onClick}
  >
    ×
  </button>
);

export function Composer({
  ref,
  path,
  members,
  shared,
  working,
}: {
  ref?: Ref<ComposerHandle>;
  /** セッションの画面の path */
  path: string;
  members: readonly ChatMember[];
  shared: readonly SharedFile[];
  /** この会話の中で作業している宛先（上に処理中の行が出ている） */
  working: ReadonlySet<string>;
}) {
  const key = `sympathy:compose:${path}`;
  const addresses = members.map((m) => m.address);
  // 直前の書きかけを戻す。最初は、参加者が 1 つのときだけ選んでおく
  const [initial] = useState((): { body: string; recipients: Recipients } => {
    const saved = sessionStorage.getItem(key);
    if (saved !== null) {
      const draft = JSON.parse(saved) as Draft;
      return { body: draft.body, recipients: restoreRecipients(draft, addresses) };
    }
    const to = addresses.length === 1 ? addresses : [];
    return { body: '', recipients: { to, mentioned: [], excluded: [] } };
  });
  const [body, setBody] = useState(initial.body);
  const [recipients, setRecipients] = useState(initial.recipients);
  const [files, setFiles] = useState<readonly Attached[]>([]);
  const [later, setLater] = useState(false);
  /** 添付の知らせ */
  const [note, setNote] = useState('');
  /** 宛先がないまま送ろうとした */
  const [unaddressed, setUnaddressed] = useState(false);
  const [sending, setSending] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [suggestion, setSuggestion] = useState<(Suggestion & { readonly active: number }) | null>(null);
  const { run, error, setError } = useAction();
  const area = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const busy = useRef(false);
  const nextKey = useRef(0);

  const to = addresses.filter((address) => recipients.to.includes(address));
  const names = shared.map((f) => f.name);

  // 参加者が 1 つになったら、書きかけがなければ選んでおく
  const joined = addresses.join('\n');
  const known = useRef(joined);
  useEffect(() => {
    if (known.current === joined) return;
    known.current = joined;
    const only = joined.split('\n');
    if (only.length === 1 && sessionStorage.getItem(key) === null) {
      setRecipients({ to: only, mentioned: [], excluded: [] });
    }
  }, [joined, key]);

  // パソコンでは、開いてすぐ打てる
  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) area.current?.focus({ preventScroll: true });
  }, []);

  const save = (text: string, next: Recipients) => {
    const draft: Draft = {
      body: text,
      to: addresses.filter((address) => next.to.includes(address)),
      excluded: next.excluded,
    };
    sessionStorage.setItem(key, JSON.stringify(draft));
  };
  /** 利用者が変えた本文と宛先は、控えに残す */
  const change = (text: string, next: Recipients) => {
    setBody(text);
    setRecipients(next);
    setUnaddressed(false);
    save(text, next);
  };
  const typed = (text: string, from: Recipients = recipients) => change(text, syncMentions(from, text, addresses));

  const suggest = () => {
    const element = area.current;
    if (element === null || document.activeElement !== element) return setSuggestion(null);
    const found = suggestionAt(element.value, element.selectionStart, members, shared);
    setSuggestion(found === null ? null : { ...found, active: 0 });
  };

  /** 入力欄の値とカーソルを直に置き換える（置き換えた後の位置を、React の描き直しに任せない） */
  const replace = (start: number, end: number, text: string, caret: number) => {
    const element = area.current as HTMLTextAreaElement;
    element.value = `${element.value.slice(0, start)}${text}${element.value.slice(end)}`;
    element.setSelectionRange(caret, caret);
    return element.value;
  };

  const pick = (candidate: Candidate) => {
    const element = area.current as HTMLTextAreaElement;
    const at = element.selectionStart;
    const current = suggestionAt(element.value, at, members, shared);
    setSuggestion(null);
    if (current === null) return;
    const space = /^\s/.test(element.value.slice(at)) ? '' : ' ';
    const inserted = `${candidate.text}${space}`;
    const value = replace(current.start, at, inserted, current.start + candidate.text.length + 1);
    // 候補で選び直した宛先は、除外を解く
    const excluded = recipients.excluded.filter((address) => address !== candidate.text.slice(1));
    typed(value, { ...recipients, excluded });
    element.focus();
  };

  const mention = () => {
    const element = area.current as HTMLTextAreaElement;
    element.focus();
    const { selectionStart: start, selectionEnd: end, value } = element;
    const before = value.slice(0, start);
    const text = before === '' || /\s$/.test(before) ? '@' : ' @';
    typed(replace(start, end, text, start + text.length));
    suggest();
  };

  useImperativeHandle(ref, () => ({
    insert(name) {
      const element = area.current as HTMLTextAreaElement;
      if (!sharedRefsIn(element.value, names).includes(name)) {
        const gap = element.value === '' || /\s$/.test(element.value) ? '' : ' ';
        element.value = `${element.value}${gap}#${name} `;
        typed(element.value);
      }
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    },
  }));

  // 候補が出ている間の Escape は、候補だけを閉じる（右のパネルより先に受ける）
  const open = suggestion !== null;
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      setSuggestion(null);
    };
    addEventListener('keydown', closeOnEscape, true);
    return () => removeEventListener('keydown', closeOnEscape, true);
  }, [open]);

  const active = suggestion?.active;
  useEffect(() => {
    if (active !== undefined) document.getElementById(`mention-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const keydown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (suggestion !== null) {
      const { found } = suggestion;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : found.length - 1;
        setSuggestion({ ...suggestion, active: (suggestion.active + step) % found.length });
        return;
      }
      if ((event.key === 'Enter' && !event.metaKey && !event.ctrlKey) || event.key === 'Tab') {
        event.preventDefault();
        const candidate = found[suggestion.active];
        if (candidate !== undefined) pick(candidate);
        return;
      }
    }
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    form.current?.requestSubmit();
  };

  const add = (added: Iterable<File>) => {
    // 送っている間は増やさない
    if (busy.current) return;
    let problem = '';
    const next = [...files];
    for (const file of added) {
      if (file.size > LIMITS.file) problem = `${file.name} は大きすぎます（1 つ ${FILE_SIZE} まで）`;
      else if (next.length >= LIMITS.files) problem = `添付は ${LIMITS.files} 個までです`;
      else next.push({ key: nextKey.current++, file });
    }
    setNote(problem);
    setFiles(next);
  };

  /** 全部を上げる。失敗したら、理由を出して null */
  const upload = async (): Promise<string[] | null> => {
    const total = files.filter((f) => f.id === undefined).length;
    const ids: string[] = [];
    let count = 0;
    for (const attached of files) {
      if (attached.id !== undefined) {
        ids.push(attached.id);
        continue;
      }
      setNote(`アップロード中（${++count} / ${total}）`);
      const { file } = attached;
      try {
        const result = file.size > LIMITS.file ? { error: TOO_LARGE } : await uploadFile(file, file.name);
        if ('error' in result) {
          setNote(`${file.name}：${result.error}`);
          return null;
        }
        ids.push(result.id);
        setFiles((list) => list.map((f) => (f.key === attached.key ? { ...f, id: result.id } : f)));
      } catch {
        setNote(UPLOAD_FAILED);
        return null;
      }
    }
    setNote('');
    return ids;
  };

  /** 送れた。本文のメンションで付いた宛先は引き継がない（次の指示が、同じ相手にも飛ばないように） */
  const sent = () => {
    const mentioned = mentionsIn(body);
    const kept = to.filter((address) => !mentioned.has(address));
    const next = kept.length === 0 && addresses.length === 1 ? addresses : kept;
    setBody('');
    setRecipients({ to: next, mentioned: [], excluded: [] });
    setFiles([]);
    setLater(false);
    sessionStorage.removeItem(key);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    if (to.length === 0) {
      setUnaddressed(true);
      area.current?.focus();
      return;
    }
    busy.current = true;
    setSending(true);
    setSuggestion(null);
    setError(null);
    const ids = await upload();
    if (ids !== null) {
      const data = new FormData();
      for (const address of to) data.append('to', address);
      data.append('body', body);
      for (const id of ids) data.append('file', id);
      if (later) data.append('later', 'on');
      await run(async () => {
        await post(apiPath(path), data);
        sent();
        return undefined;
      });
    }
    busy.current = false;
    setSending(false);
  };

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  const drag = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(false);
      add(event.dataTransfer.files);
    },
  };
  const paste = (event: ClipboardEvent) => {
    const pasted = event.clipboardData.files;
    if (pasted.length === 0) return;
    event.preventDefault();
    add(pasted);
  };

  // 切断・未登録は直す必要があるので目立たせ、作業中は知らせるだけ
  const problems: string[] = [];
  const notes: string[] = [];
  for (const member of members) {
    if (!to.includes(member.address)) continue;
    const state = stateOf(member);
    if (state === 'offline') problems.push(`${member.address} は切断中です。接続したら届きます`);
    else if (state === 'stale') problems.push(`${member.address} は応答がありません。届くのが遅れるかもしれません`);
    else if (state === 'unregistered') problems.push(`${member.address} は登録がないので送れません`);
    else if (state === 'busy' && !working.has(member.address))
      notes.push(`${member.address} は別の作業中です。送ると順番待ちになります`);
  }
  const needsRecipient = unaddressed && to.length === 0;
  const status = needsRecipient ? '宛先を選ぶか、本文に @ で指定してください' : [...problems, ...notes].join(' ／ ');

  // 本文の `#名前` で添わる共有ファイル（F31）は、添付と同じ列に出す
  const refs = sharedRefsIn(body, names).flatMap((name) => shared.find((f) => f.name === name) ?? []);
  const tooMany = refs.length + files.length > LIMITS.files;

  return (
    <div className="px-3 pt-1 pb-3 md:px-6 md:pb-5">
      <form
        ref={form}
        className="relative mx-auto w-full max-w-4xl"
        aria-label="指示を送る"
        onSubmit={submit}
        {...drag}
      >
        <ErrorAlert text={error} />
        {suggestion !== null && (
          <div
            id="mention-list"
            role="listbox"
            aria-label="宛先・共有ファイルの候補"
            className="absolute bottom-full left-0 z-20 mb-1 max-h-64 w-full max-w-lg overflow-y-auto rounded-lg border bg-popover p-1 text-sm shadow-lg"
          >
            {suggestion.found.map((candidate, i) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: 選ぶキーは、入力欄が受ける
              <div
                key={candidate.text}
                id={`mention-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === suggestion.active}
                className="flex cursor-pointer items-center gap-2 rounded-md p-2 hover:bg-accent aria-selected:bg-accent"
                // 入力欄からフォーカスを移さない
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => pick(candidate)}
              >
                {candidate.state !== undefined && <StateDot state={candidate.state} />}
                <b className="min-w-0 [overflow-wrap:anywhere]">{candidate.title}</b>
                <small className="whitespace-nowrap text-muted-foreground">{candidate.note}</small>
                <span className="min-w-0 flex-1 truncate text-muted-foreground max-md:hidden">{candidate.detail}</span>
              </div>
            ))}
          </div>
        )}
        <div
          className={cn(
            'rounded-2xl border bg-card shadow-lg shadow-foreground/5 transition-shadow focus-within:border-ring/60 focus-within:ring-3 focus-within:ring-ring/15',
            dropping && 'border-2 border-dashed border-primary bg-accent',
          )}
        >
          <fieldset className="flex max-h-24 min-w-0 flex-wrap items-center gap-1.5 overflow-y-auto px-4 pt-3">
            <legend className="float-left mr-1.5 text-xs font-semibold text-muted-foreground">宛先</legend>
            {members.map((member) => (
              <label key={member.address} title={member.description} className="relative min-w-0 text-xs">
                <input
                  type="checkbox"
                  className="peer sr-only"
                  name="to"
                  value={member.address}
                  checked={to.includes(member.address)}
                  onChange={(event) =>
                    change(body, toggleRecipient(recipients, member.address, event.target.checked, body))
                  }
                />
                <span className="flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-foreground/80 [overflow-wrap:anywhere] transition-colors peer-checked:border-primary peer-checked:bg-primary peer-checked:font-semibold peer-checked:text-primary-foreground peer-checked:after:content-['✓'] peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 hover:border-primary">
                  <StateDot state={stateOf(member)} />
                  {member.address}
                </span>
              </label>
            ))}
          </fieldset>
          {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: 候補の一覧が出ているかを、読み上げに伝える */}
          <textarea
            ref={area}
            name="body"
            rows={2}
            required
            readOnly={sending}
            aria-label="指示"
            aria-autocomplete="list"
            aria-controls="mention-list"
            aria-expanded={open}
            aria-activedescendant={suggestion === null ? undefined : `mention-${suggestion.active}`}
            placeholder="指示を入力。@ で宛先、# で共有ファイル"
            className="block field-sizing-content max-h-[35vh] min-h-16 w-full resize-none bg-transparent px-4 py-2.5 leading-7 outline-none placeholder:text-muted-foreground/80"
            value={body}
            onChange={(event) => {
              typed(event.target.value);
              // 変換の途中の文字で、候補を出し直さない
              if (!(event.nativeEvent as InputEvent).isComposing) suggest();
            }}
            onCompositionEnd={suggest}
            onClick={suggest}
            onBlur={() => setSuggestion(null)}
            onKeyDown={keydown}
            onPaste={paste}
          />
          {(refs.length > 0 || files.length > 0) && (
            <ul className="flex max-h-36 flex-wrap gap-2 overflow-y-auto px-3 pb-1 text-sm" aria-label="添えるもの">
              {tooMany && (
                <li className={cn(chip, 'border-warning text-warning')} role="alert">
                  添付は、共有ファイルと合わせて {LIMITS.files} 個までです
                </li>
              )}
              {refs.map((file) => (
                <li key={`ref-${file.name}`} data-ref={file.name} className={cn(chip, 'border-primary bg-accent')}>
                  <i aria-hidden="true" className="font-bold text-primary not-italic">
                    #
                  </i>
                  <span>{file.name}</span>
                  <small className="whitespace-nowrap text-muted-foreground">
                    版 {file.version}・{formatSize(file.size)}
                  </small>
                  <Remove
                    name={file.name}
                    onClick={() => {
                      typed(withoutSharedRef(body, names, file.name));
                      area.current?.focus();
                    }}
                  />
                </li>
              ))}
              {files.map((attached) => (
                <li key={attached.key} className={chip}>
                  <span>{attached.file.name}</span>
                  <small className="whitespace-nowrap text-muted-foreground">{formatSize(attached.file.size)}</small>
                  <Remove
                    name={attached.file.name}
                    disabled={sending}
                    onClick={() => {
                      setFiles((list) => list.filter((f) => f.key !== attached.key));
                      setNote('');
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-1 px-2.5 pt-1 pb-2.5">
            <label className="relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap text-muted-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-muted hover:text-foreground">
              <Paperclip className="size-3.5" />
              添付
              <input
                type="file"
                multiple
                className="sr-only"
                disabled={sending}
                onChange={(event) => {
                  add(event.target.files ?? []);
                  // 外したファイルを、もう一度選べるようにする
                  event.target.value = '';
                }}
              />
            </label>
            <Button type="button" variant="ghost" size="sm" onPointerDown={(e) => e.preventDefault()} onClick={mention}>
              <AtSign />
              宛先
            </Button>
            <label
              className="flex cursor-pointer items-center gap-1.5 px-2 text-xs whitespace-nowrap"
              title="エージェントを起こさず、端末の受信箱に置きます"
            >
              <input
                type="checkbox"
                name="later"
                className="size-4 accent-primary"
                checked={later}
                onChange={(event) => setLater(event.target.checked)}
              />
              <span>あとで</span>
            </label>
            <small className="ml-auto min-w-0 truncate text-xs text-muted-foreground max-md:invisible">
              ⌘ / Ctrl + Enter で送信・Markdown 可
            </small>
            <Button type="submit" size="sm" disabled={sending}>
              <span>{to.length > 1 ? `${to.length} 件に送る` : '送る'}</span>
              <Send />
            </Button>
          </div>
        </div>
        {status !== '' && (
          <p
            role="status"
            className={cn(
              'mt-2 text-xs',
              needsRecipient || problems.length > 0 ? 'text-warning' : 'text-muted-foreground',
            )}
          >
            {status}
          </p>
        )}
        {note !== '' && (
          <p role="status" className="mt-2 text-xs text-warning">
            {note}
          </p>
        )}
      </form>
    </div>
  );
}
