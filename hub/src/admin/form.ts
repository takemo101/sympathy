// フォームの値の読み出し。文字でない値（ファイル・欠け）は空にする。前後を削る・長さで切るのは、呼ぶ側の規則

export const field = (body: FormData | Record<string, unknown>, name: string): string => {
  const value = body instanceof FormData ? body.get(name) : body[name];
  return typeof value === 'string' ? value : '';
};

/** 同じ名前の欄（チェックボックスなど）の値の並び */
export const fieldList = (data: FormData, name: string): string[] => data.getAll(name).map(String);

/** 複数行の欄。フォームの送信は改行を CRLF にする */
export const textField = (data: FormData, name: string): string => field(data, name).replaceAll('\r\n', '\n');
