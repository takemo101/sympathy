// 表。狭い画面では、行を見出しつきの縦の並びにする
import type { MouseEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export interface Column<T> {
  /** 見出し。`操作` の列は、見出しを見せずに読み上げだけにする */
  readonly head: string;
  readonly cell: (row: T) => ReactNode;
  readonly className?: string;
}

export const NoRows = ({ children }: { children: ReactNode }) => (
  <Card className="p-4 text-sm text-muted-foreground">
    {/* Card は縦の並びなので、文の中のリンクで改行しないように包む */}
    <p>{children}</p>
  </Card>
);

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  href,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** 行の全体を押したときの移動先 */
  href?: (row: T) => string;
}) {
  const navigate = useNavigate();
  const open = (event: MouseEvent, row: T) => {
    if (href === undefined || (event.target as Element).closest('a, button, input, select, label') !== null) return;
    // 文字を選んだだけなら、移らない
    if (window.getSelection()?.isCollapsed === false) return;
    void navigate(href(row));
  };
  return (
    <Card className="overflow-x-auto p-0 shadow-xs">
      <Table>
        <TableHeader className="bg-muted/70 max-md:hidden [&_th]:h-9 [&_th]:px-4 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted-foreground">
          <TableRow>
            {columns.map((column) =>
              column.head === '操作' ? (
                <TableHead key={column.head} aria-label={column.head} />
              ) : (
                <TableHead key={column.head}>{column.head}</TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={rowKey(row)}
              className={cn('max-md:block max-md:px-4 max-md:py-3', href !== undefined && 'cursor-pointer')}
              onClick={(event) => open(event, row)}
            >
              {columns.map((column) => (
                <TableCell
                  key={column.head}
                  data-label={column.head === '操作' ? undefined : column.head}
                  className={cn(
                    'px-4 py-3 whitespace-normal [overflow-wrap:anywhere]',
                    'max-md:flex max-md:gap-3 max-md:px-0 max-md:py-0.5',
                    'max-md:before:w-20 max-md:before:shrink-0 max-md:before:text-xs max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]',
                    column.className,
                  )}
                >
                  {column.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
