// `api/` の型は、Worker のモジュールの型を読む。その中で使う Workers の型だけを、DOM の型と並べて宣言する
type SqlStorage = import('@cloudflare/workers-types').SqlStorage;
