// アプリの在席（F21）：アプリが使う時だけ、ハブへ知らせる
const PRESENCE_MS = 4000;
const PRESENCE_GAP_MS = 500;

export function presenceBeacon({
  send,
  show,
  closed,
}: {
  /** ハブへ在席を知らせ、いまいる人を受け取る */
  send: (body: string) => Promise<unknown>;
  show: (people: unknown) => void;
  /** 枠が別の文書へ移った */
  closed: () => boolean;
}): { report: (value: unknown) => void; stop: () => void } {
  // `randomUUID` は https か localhost でしか使えない
  const client = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let here: string | null = null;
  let present = false;
  // 知らせは 1 つずつ。続けて変わる値は、まとめて次の 1 回で送る（枠が回し続けても、要求を増やさない）
  let beating = false;
  let changed = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  const beat = async (): Promise<void> => {
    if (document.hidden || closed()) return;
    if (beating) {
      changed = true;
      return;
    }
    beating = true;
    try {
      const found = (await send(JSON.stringify({ client, value: here }))) as { people: unknown };
      show(found.people);
    } finally {
      setTimeout(() => {
        beating = false;
        if (!changed) return;
        changed = false;
        void beat().catch(() => {});
      }, PRESENCE_GAP_MS);
    }
  };
  return {
    /** 枠からの知らせ。`value` があれば、自分の値にする */
    report: (value) => {
      if (value !== undefined) here = value === null ? null : JSON.stringify(value);
      if (present && value === undefined) return;
      if (!present) interval = setInterval(() => void beat().catch(() => {}), PRESENCE_MS);
      present = true;
      void beat().catch(() => {});
    },
    stop: () => clearInterval(interval),
  };
}
