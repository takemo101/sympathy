// 管理画面（1 ページのアプリ、ADR-0037）。経路は、画面ごとのファイル（screens/）が持つ
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppLayout } from '@/components/layout';
import { NotFound, RouteError } from '@/components/route-error';
import { get } from '@/lib/api';
import { artifactRoutes } from '@/screens/artifacts';
import { chatRoutes } from '@/screens/chat';
import { fileRoutes } from '@/screens/files';
import { machineRoutes } from '@/screens/machines';
import { messageRoutes } from '@/screens/messages';
import { peopleRoutes } from '@/screens/people';
import type { NavData } from '../api/nav.ts';

const router = createBrowserRouter([
  {
    loader: () => get<NavData>('/admin/api/nav'),
    // 端末の状態と移動先は、移るたびに読み直す
    shouldRevalidate: () => true,
    element: <AppLayout />,
    // 最初の読み込みの間は、何も出さない
    hydrateFallbackElement: <div />,
    children: [
      {
        errorElement: <RouteError />,
        children: [
          ...chatRoutes,
          ...machineRoutes,
          ...messageRoutes,
          ...fileRoutes,
          ...artifactRoutes,
          ...peopleRoutes,
          { path: '/admin/*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
