import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { ApiError, reasonOf } from '@/lib/api';
import { Muted } from './common.tsx';
import { Page } from './layout.tsx';

const MISSING = '対象は削除されたか、存在しません。';

export const NotFound = () => (
  <Page title="見つかりません">
    <Muted className="mb-3">{MISSING}</Muted>
    <Button asChild variant="outline">
      <Link to="/admin">戻る</Link>
    </Button>
  </Page>
);

export function RouteError() {
  const error = useRouteError();
  if ((error instanceof ApiError || isRouteErrorResponse(error)) && error.status === 404) return <NotFound />;
  return (
    <Page title="読み込めませんでした">
      <Muted className="mb-3">{reasonOf(error)}</Muted>
      <Button variant="outline" onClick={() => location.reload()}>
        読み直す
      </Button>
    </Page>
  );
}
