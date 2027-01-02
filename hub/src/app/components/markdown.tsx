// 本文の整形（Markdown・コード・図・HTML の枠）
export function Markdown({ text, className }: { text: string; messageId?: string; className?: string }) {
  return <pre className={className}>{text}</pre>;
}
