// アーティファクトを、いま開いている人（F25）。その場だけの情報で、保存しない（休止で消えてよい）
const STALE_MS = 15_000;
const PEOPLE_MAX = 50;
/** 1 人が占められる画面の数（1 人で席を埋めさせない） */
const SEATS_PER_PERSON = 5;
const VALUE_MAX = 4000;
const CLIENT = /^[A-Za-z0-9-]{1,64}$/;

interface Seat {
  readonly person: string;
  value: unknown;
  readonly since: number;
  seen: number;
}

export interface Present {
  readonly id: string;
  readonly name: string;
  readonly me: boolean;
  readonly value: unknown;
  readonly since: number;
}

export class Presence {
  private readonly rooms = new Map<string, Map<string, Seat>>();

  /**
   * 知らせて、開いている画面の一覧を受け取る。席は人と画面の組で持つ：他の人の席は書き換えられない。
   * 形が違えば null
   */
  beat(
    artifact: string,
    person: string,
    client: unknown,
    value: unknown,
    now: number,
    nameOf: (person: string) => string,
  ): Present[] | null {
    if (typeof client !== 'string' || !CLIENT.test(client)) return null;
    if (value !== null && (typeof value !== 'string' || value.length > VALUE_MAX)) return null;
    let parsed: unknown = null;
    try {
      if (value !== null) parsed = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
    let room = this.rooms.get(artifact);
    if (room === undefined) {
      room = new Map();
      this.rooms.set(artifact, room);
    }
    for (const [key, seat] of room) if (now - seat.seen > STALE_MS) room.delete(key);
    const key = `${person}\n${client}`;
    const seat = room.get(key);
    if (seat !== undefined) {
      seat.value = parsed;
      seat.seen = now;
    } else if (
      room.size < PEOPLE_MAX &&
      [...room.values()].filter((s) => s.person === person).length < SEATS_PER_PERSON
    ) {
      room.set(key, { person, value: parsed, since: now, seen: now });
    }
    return [...room].map(([id, s]) => ({
      id: id.slice(id.indexOf('\n') + 1),
      name: nameOf(s.person),
      me: id === key,
      value: s.value,
      since: s.since,
    }));
  }

  remove(artifact: string): void {
    this.rooms.delete(artifact);
  }
}
