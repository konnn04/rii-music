import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { useEffect } from "react";
import { api, ApiError, type Me } from "./lib/api";
import { queryClient } from "./lib/queries";
import { AppShell } from "./components/layout/AppShell";
import { Toaster } from "./components/ui/Toast";
import { TitleBar } from "./components/layout/TitleBar";
import { Spinner } from "./components/ui/misc";
import { Button } from "./components/ui/Button";
import { Icon } from "./components/ui/Icon";
import { Login } from "./pages/Login";
import { HomePage } from "./pages/Home";
import { LibraryPage, type LibTab } from "./pages/Library";
import { SharePage } from "./pages/Share";
import { DocsPage } from "./pages/Docs";
import { t } from "./i18n";
import type { TrackSort } from "./lib/queries";

function Root() {
  // Public pages: a shared song and the API docs work signed out.
  const path = location.pathname;
  if (path.startsWith("/s/")) return <Public><SharePage token={decodeURIComponent(path.slice(3))} /></Public>;
  if (path === "/docs" || path.startsWith("/docs/")) return <Public><DocsPage /></Public>;
  return <Private />;
}

function Public({ children }: { children: React.ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={500}>
      {children}
      <Toaster />
    </Tooltip.Provider>
  );
}

function Private() {
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/api/me"),
    // Server errors: a few tries. No connection: one, then the offline screen.
    retry: (n, e) => (e instanceof ApiError ? e.status !== 401 && n < 3 : navigator.onLine && n < 1),
    staleTime: 60_000,
    networkMode: "offlineFirst",
  });
  // Back online: try again.
  useEffect(() => {
    const again = () => void me.refetch();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [me.refetch]);
  // The queue lives in localStorage: a different account on this browser
  // starts with an empty one instead of the previous person's.
  const uid = me.data?.user.id;
  useEffect(() => {
    if (!uid) return;
    const prev = localStorage.getItem("rii-uid");
    if (prev === uid) return;
    localStorage.setItem("rii-uid", uid);
    if (prev !== null || localStorage.getItem("rii-player")) {
      localStorage.removeItem("rii-player");
      localStorage.removeItem("rii-pos");
      location.reload();
    }
  }, [uid]);
  let body;
  if (me.isLoading) body = <Spinner className="h-dvh pt-titlebar" />;
  else if (me.error instanceof ApiError && me.error.status === 401)
    body = (
      <Login
        onDone={() => {
          queryClient.clear();
          me.refetch();
        }}
      />
    );
  else if (!me.data && me.error)
    // No connection and no offline copy of the account (offline listening off,
    // or never opened online on this device): say so instead of a broken shell.
    body = <OfflineScreen onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  else body = <AppShell />;
  return (
    <Tooltip.Provider delayDuration={500}>
      <TitleBar signedIn={!!me.data} />
      {body}
      <Toaster />
    </Tooltip.Provider>
  );
}

function OfflineScreen({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const offline = !navigator.onLine;
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <Icon name="globe" size={40} className="text-fg-muted" />
      <h1 className="text-title-2">{offline ? t("ui.offline.screenTitle") : t("ui.offline.serverTitle")}</h1>
      <p className="max-w-sm text-body text-fg-muted">{t("ui.offline.screenBody")}</p>
      <Button variant="primary" icon="retry" loading={retrying} onClick={onRetry}>
        {t("ui.offline.retry")}
      </Button>
    </div>
  );
}

// Pages other than Home and Library load when first opened (smaller first
// download; the service worker still precaches every chunk for offline use).
const SearchPage = lazyRouteComponent(() => import("./pages/Search"), "SearchPage");
const PlaylistPage = lazyRouteComponent(() => import("./pages/Detail"), "PlaylistPage");
const AlbumPage = lazyRouteComponent(() => import("./pages/Detail"), "AlbumPage");
const ArtistPage = lazyRouteComponent(() => import("./pages/Detail"), "ArtistPage");
const DownloadsPage = lazyRouteComponent(() => import("./pages/Downloads"), "DownloadsPage");
const HistoryPage = lazyRouteComponent(() => import("./pages/History"), "HistoryPage");
const SettingsPage = lazyRouteComponent(() => import("./pages/Settings"), "SettingsPage");
const DiscoverPage = lazyRouteComponent(() => import("./pages/Discover"), "DiscoverPage");
const AdminPage = lazyRouteComponent(() => import("./pages/Admin"), "AdminPage");

const rootRoute = createRootRoute({
  component: Root,
  notFoundComponent: () => <p className="p-8 text-body text-fg-muted">{t("common.notFound")}</p>,
});

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

const routes = [
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/search",
    component: SearchPage,
    validateSearch: (s: Record<string, unknown>): { q?: string; scope?: "library" | "web" } => ({
      q: str(s.q),
      scope: s.scope === "web" ? "web" : undefined,
    }),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/library",
    component: LibraryPage,
    validateSearch: (s: Record<string, unknown>): { tab?: LibTab; sort?: TrackSort } => ({
      tab: (["songs", "artists", "albums", "playlists"] as const).find((t) => t === s.tab),
      sort: (["added", "title", "artist", "plays"] as const).find((t) => t === s.sort),
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/playlist/$id", component: PlaylistPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/album/$artist/$name", component: AlbumPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/artist/$name", component: ArtistPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/downloads", component: DownloadsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/discover", component: DiscoverPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/history", component: HistoryPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPage, validateSearch: (s: Record<string, unknown>): { tab?: string } => ({ tab: str(s.tab) }) }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/admin",
    component: AdminPage,
    validateSearch: (s: Record<string, unknown>): { tab?: "users" | "system"; user?: string } => ({
      tab: s.tab === "system" ? "system" : undefined,
      user: str(s.user),
    }),
  }),
];

export const router = createRouter({
  routeTree: rootRoute.addChildren(routes),
  defaultPreload: false,
  scrollRestoration: false,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
