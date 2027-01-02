// コピーのボタンが付いた文。キーや招待の文は、ここに出すだけで、URL にも保存にも残さない
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

export function CopyBlock({ text }: { text: string }) {
  const [label, setLabel] = useState('コピー');
  useEffect(() => {
    if (label === 'コピー') return;
    const timer = setTimeout(() => setLabel('コピー'), 2000);
    return () => clearTimeout(timer);
  }, [label]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setLabel('コピーしました');
    } catch {
      setLabel('コピーできません');
    }
  };
  return (
    <div className="mb-3 rounded-lg border bg-muted">
      <div className="flex justify-end px-1 pt-1">
        <Button type="button" variant="ghost" size="xs" onClick={copy}>
          {label}
        </Button>
      </div>
      <pre className="px-3 pb-3 font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
    </div>
  );
}
