// 招待された人が開く画面（F20）。まだメンバーではないので、移動先は出さない
import { JOIN_NAME_MAX } from '../people.ts';
import { Document } from './shell.tsx';

export const JoinPage = ({ action, email }: { action: string; email: string }) => (
  <Document title="sympathy への招待">
    <main class="mx-auto flex max-w-sm flex-col gap-4 px-4 pt-[12vh]">
      <p class="text-sm font-bold text-muted-foreground">sympathy</p>
      <h1 class="text-xl font-semibold">招待されています</h1>
      <p class="text-sm text-muted-foreground">{email} で申し込みます。管理者の承認後に使えます。</p>
      <form class="grid gap-3" method="post" action={action}>
        <div class="grid gap-1.5">
          <label class="text-sm font-medium" for="join-name">
            表示する名前
          </label>
          <input
            class="h-9 rounded-md border bg-background px-3 text-base md:text-sm"
            id="join-name"
            name="name"
            maxlength={JOIN_NAME_MAX}
            required
            autofocus
          />
        </div>
        <button
          class="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          type="submit"
        >
          参加を申し込む
        </button>
      </form>
    </main>
  </Document>
);
