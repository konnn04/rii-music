import { lazy, Suspense, useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useIsDesktop } from "@/lib/useMedia";
import { queryClient, useJobs, useMe, usePlaylists, useSettings, useToggleLike } from "@/lib/queries";
import { api, type Playlist } from "@/lib/api";
import { engine } from "@/player/engine";
import { initSpeaker } from "@/player/speaker";
import { usePlayer } from "@/player/store";
import { useShortcuts } from "@/player/shortcuts";
import { startSync } from "@/player/sync";
import { applyAccent, applyTheme } from "@/lib/theme";
import { connectEvents } from "@/lib/events";
import { Icon, type IconName } from "../ui/Icon";
import { IconButton } from "../ui/Button";
import { Collage } from "../ui/Cover";
import { toast } from "../ui/Toast";
import { TRACK_DRAG_MIME, useScrollEl } from "../TrackList";
import { GlobalDialogs, openDialog } from "../dialogs";
import { MiniPlayer, PlayerBar } from "./PlayerBar";
import { MobileNowPlaying, RightPanel } from "./NowPlaying";
import { PlayerStudio } from "@/studio/PlayerStudio";
import { StudioPanel } from "@/studio/StudioPanel";
import { useApplyTheme } from "@/studio/themes";
import { useVideoLookahead } from "@/studio/Video";
import type { Track } from "@/lib/api";
import { CollectionContextMenu } from "@/components/CollectionMenu";
import { Tooltip } from "../ui/Tooltip";
import { Kbd } from "../ui/Kbd";
import { toggleSidebar, useSidebar } from "@/lib/sidebar";
import { t, tn, syncLang } from "@/i18n";
import { useBranding } from "@/lib/branding";
import { Onboarding } from "@/pages/Onboarding";
import { RemoteSheet } from "@/components/RemoteBanner";
import { PullToRefresh } from "./PullToRefresh";
import { clearStored, initOffline, useOffline } from "@/lib/offline";
import { useFollows } from "@/lib/follows";
import { useNet } from "@/player/net";
import { initRoom } from "@/player/room";
import { handleDeepLink } from "@/lib/deeplink";
import { FeedbackPrompt } from "@/components/Feedback";
import { AppDownloadPrompt } from "@/components/AppDownload";
import { RoomButton, RoomStrip } from "@/components/RoomDialog";
import { FollowedRow } from "@/components/Follow";
import { useAppMode } from "@/lib/desktop";
import { useFrame } from "@/lib/frame";
import { useKaraoke } from "@/karaoke/store";

const KaraokeView = lazy(() => import("@/karaoke/KaraokeView"));

// `header`: shown as an icon in the top bar (desktop) and the mobile header
// instead of the sidebar / tab bar; tablets (no top bar) keep it in the sidebar.
// `account`: reached from the account chip in the top bar, so the sidebar only
// shows it on tablets.
const nav: { to: string; key: string; icon: IconName; mobile?: boolean; admin?: boolean; header?: boolean; account?: boolean }[] = [
  { to: "/", key: "home", icon: "home", mobile: true },
  { to: "/search", key: "search", icon: "search", mobile: true },
  { to: "/library", key: "library", icon: "library", mobile: true },
  { to: "/discover", key: "discover", icon: "radio", mobile: true },
  { to: "/downloads", key: "downloads", icon: "download", header: true },
  { to: "/history", key: "history", icon: "stats" },
  { to: "/settings", key: "settings", icon: "settings", account: true },
  { to: "/admin", key: "admin", icon: "shield", admin: true, header: true },
];
const label = (k: string) => t(`common.nav.${k}`);

export function AppShell() {
  const scrollEl = useScrollEl((s) => s.el);
  const setScrollEl = useCallback((el: HTMLElement | null) => useScrollEl.setState({ el }), []);
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  const desktop = useIsDesktop();
  const settings = useSettings();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const karaokeOpen = useKaraoke((s) => s.open);

  useEffect(() => {
    engine.init();
    initSpeaker();
    startSync(); // one player at a time across tabs and devices
    void initOffline();
    // Back into a Nghe chung room after a reload, then riimusic:// links (?room= / ?track=).
    void initRoom().finally(handleDeepLink);
    connectEvents();
    // Karaoke AI mode: separate the current song when needed (loaded on demand).
    void import("@/karaoke/separate").then((k) => {
      k.startKaraokeAuto();
      void k.loadCachedInstrumentals();
    });
  }, []);
  useEffect(() => {
    if (!settings.data) return;
    engine.configure(settings.data);
    applyTheme(settings.data.theme);
    applyAccent(settings.data.accent);
    syncLang(settings.data.language);
  }, [settings.data]);
  useEffect(() => {
    scrollEl?.scrollTo({ top: 0 });
  }, [pathname, scrollEl]);
  // Mobile Now Playing is not used on desktop: the right panel takes over.
  useEffect(() => {
    if (desktop && usePlayer.getState().npOpen) usePlayer.getState().setNp(false);
  }, [desktop]);
  useShortcuts();
  useApplyTheme();
  useVideoLookahead();

  return (
    <>
      <div className="flex h-dvh flex-col overflow-hidden bg-canvas pt-titlebar">
        <MobileHeader innerRef={setHeaderEl} />
        <PullToRefresh scrollEl={scrollEl ?? null} headerEl={headerEl} />
        <div className="flex min-h-0 flex-1 gap-2 md:p-2 md:pb-0">
          {/* Settings takes the sidebar's room; its own close button leads back. */}
          {pathname !== "/settings" && <Sidebar />}
          <main ref={setScrollEl} className="relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain md:rounded-card" id="main">
            <div className="min-h-full pb-[calc(var(--spacing-tabbar)+var(--spacing-miniplayer)+24px+env(safe-area-inset-bottom))] md:pb-8">
              <TopBar />
              <div className="mx-auto w-full max-w-[1280px]">
                <Outlet />
              </div>
            </div>
          </main>
          <RightPanel />
        </div>
        <RoomStrip className="mx-2 mb-1 hidden md:flex" />
        <PlayerBar />
        <RemoteSheet />
        <div className="fixed inset-x-0 bottom-0 z-[40] md:hidden">
          <RoomStrip className="mx-2 mb-1" />
          <MiniPlayer />
          <TabBar />
        </div>
      </div>
      {!desktop && <MobileNowPlaying />}
      <PlayerStudio />
      {karaokeOpen && (
        <Suspense fallback={null}>
          <KaraokeView />
        </Suspense>
      )}
      <StudioPanel />
      <OfflineBanner />
      <GlobalDialogs />
      <FeedbackPrompt />
      {settings.data?.onboarded && <AppDownloadPrompt />}
      {settings.data && !settings.data.onboarded && <Onboarding />}
    </>
  );
}

function useActiveJobs() {
  const { data } = useJobs();
  return data?.jobs.filter((j) => j.status === "queued" || j.status === "downloading" || j.status === "processing").length ?? 0;
}

function isActive(pathname: string, to: string) {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(to + "/");
}

function TabBar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const jobs = useActiveJobs();
  return (
    <nav className="flex h-[calc(var(--spacing-tabbar)+env(safe-area-inset-bottom))] items-start justify-around bg-canvas/95 pb-safe backdrop-blur" aria-label={t("common.nav.mainNav")}>
      {nav
        .filter((n) => n.mobile)
        .map((n) => {
          const on = isActive(pathname, n.to);
          return (
            <Link
              key={n.to}
              to={n.to}
              className={`focus-ring relative flex h-[var(--spacing-tabbar)] min-w-16 flex-col items-center justify-center gap-0.5 rounded-control text-caption ${on ? "text-fg" : "text-fg-muted"}`}
              aria-current={on ? "page" : undefined}
            >
              <Icon name={n.icon} size={24} className={on ? "text-accent" : ""} />
              {n.key === "search" ? t("common.nav.searchShort") : label(n.key)}
              {n.to === "/downloads" && jobs > 0 && (
                <span className="absolute right-3 top-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-fg-on-accent">{jobs}</span>
              )}
            </Link>
          );
        })}
    </nav>
  );
}

function samePath(pathname: string, path: string): boolean {
  try {
    return decodeURIComponent(pathname) === path;
  } catch {
    return false;
  }
}

function hasTrackDrag(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types).includes(TRACK_DRAG_MIME);
}

function Sidebar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const desktop = useIsDesktop();
  const collapsed = useSidebar((s) => s.collapsed);
  const wide = desktop && !collapsed; // tablets always get the icons
  const jobs = useActiveJobs();
  const playlists = usePlaylists();
  const navigate = useNavigate();
  const isAdmin = useMe().data?.user.role === "admin";
  const brand = useBranding();
  const toggleLike = useToggleLike();
  const follows = useFollows();
  const [draggingTracks, setDraggingTracks] = useState(false);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  useEffect(() => {
    const onStart = (e: DragEvent) => {
      if (hasTrackDrag(e.dataTransfer)) setDraggingTracks(true);
    };
    const onEnd = () => {
      setDraggingTracks(false);
      setDropTargetId(null);
    };
    window.addEventListener("dragstart", onStart);
    window.addEventListener("dragend", onEnd);
    return () => {
      window.removeEventListener("dragstart", onStart);
      window.removeEventListener("dragend", onEnd);
    };
  }, []);

  const handleDrop = async (e: ReactDragEvent<HTMLButtonElement>, p: Playlist) => {
    if (!hasTrackDrag(e.dataTransfer)) return;
    e.preventDefault();
    setDropTargetId(null);
    setDraggingTracks(false);
    let ids: string[] = [];
    try {
      const parsed: unknown = JSON.parse(e.dataTransfer.getData(TRACK_DRAG_MIME));
      if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
    } catch {
      return;
    }
    if (!ids.length) return;
    const name = p.id === "liked" ? t("common.nav.liked") : p.name;
    try {
      if (p.id === "liked") {
        await Promise.all(ids.map((id) => toggleLike.mutateAsync({ id, liked: true })));
      } else {
        await api(`/api/playlists/${p.id}/items`, { method: "POST", json: { trackIds: ids } });
        queryClient.invalidateQueries({ queryKey: ["playlists"] });
        queryClient.invalidateQueries({ queryKey: ["playlist", p.id] });
      }
      toast(t("ui.drag.added", { n: ids.length, name }), "success");
    } catch (err) {
      if (p.id !== "liked") {
        toast((err as Error)?.message ?? t("common.error"), "error");
      }
    }
  };

  return (
    <aside
      className={`hidden shrink-0 flex-col gap-2 transition-[width] duration-base ease-out md:flex ${wide ? "w-[var(--spacing-sidebar)]" : "w-[var(--spacing-sidebar-collapsed)]"}`}
      aria-label={t("common.nav.sidebar")}
    >
      <nav className="flex flex-col gap-1 rounded-card bg-surface-1 p-2" aria-label={t("common.nav.mainNav")}>
        <div className={`mb-1 hidden h-12 items-center gap-2 lg:flex ${wide ? "px-3" : "justify-center"}`}>
          <img src={brand.logoUrl} alt="" className="size-7 rounded-xs object-contain" />
          {wide && <span className="min-w-0 flex-1 truncate text-title-3 tracking-tight">{brand.name}</span>}
        </div>
        {nav.filter((n) => !n.admin || isAdmin).map((n) => {
          const on = isActive(pathname, n.to);
          const link = (
            <Link
              key={n.to}
              to={n.to}
              aria-current={on ? "page" : undefined}
              aria-label={label(n.key)}
              className={`focus-ring state-layer relative flex h-11 items-center gap-3 overflow-hidden rounded-control px-3 text-label ${wide ? "" : "justify-center"} ${
                on ? "bg-accent-soft text-fg" : "text-fg-muted hover:text-fg"
              } ${n.header || n.account ? "lg:hidden" : ""}`}
            >
              <Icon name={n.icon} className={on ? "text-accent" : ""} />
              {wide && <span className="truncate">{label(n.key)}</span>}
              {n.to === "/downloads" && jobs > 0 && (
                <span className="absolute right-1 top-1 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-fg-on-accent">
                  {jobs}
                </span>
              )}
            </Link>
          );
          return wide ? link : <Tooltip key={n.to} content={label(n.key)} side="right">{link}</Tooltip>;
        })}
      </nav>
      <section className="hidden min-h-0 flex-1 flex-col rounded-card bg-surface-1 p-2 lg:flex" aria-label="Playlist">
        <div className={`flex h-11 shrink-0 items-center ${wide ? "justify-between px-3" : "justify-center"}`}>
          {wide && <span className="truncate text-overline uppercase text-fg-subtle">{t("common.nav.playlists")}</span>}
          <IconButton icon="plus" label={t("common.nav.newPlaylist")} onClick={() => openDialog({ kind: "newPlaylist" })} size={20} className={wide ? "-mr-2 size-9" : "size-9"} />
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${wide ? "" : "no-scrollbar"}`}>
          {playlists.data?.map((p) => {
            const on = pathname === `/playlist/${p.id}`;
            const canDrop = p.kind === "manual" || p.id === "liked";
            const isOver = canDrop && dropTargetId === p.id;
            const name = p.id === "liked" ? t("common.nav.liked") : p.name;
            const row = (
              <button
                key={p.id}
                aria-label={wide ? undefined : name}
                onClick={() => navigate({ to: "/playlist/$id", params: { id: p.id } })}
                onDragOver={
                  canDrop
                    ? (e) => {
                        if (!hasTrackDrag(e.dataTransfer)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                        if (dropTargetId !== p.id) setDropTargetId(p.id);
                      }
                    : undefined
                }
                onDragLeave={
                  canDrop
                    ? (e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setDropTargetId((cur) => (cur === p.id ? null : cur));
                        }
                      }
                    : undefined
                }
                onDrop={canDrop ? (e) => void handleDrop(e, p) : undefined}
                className={`focus-ring state-layer flex h-14 w-full items-center gap-3 rounded-control text-left transition-colors ${wide ? "px-2" : "justify-center"} ${
                  isOver
                    ? "bg-accent-soft ring-2 ring-inset ring-accent"
                    : canDrop && draggingTracks
                      ? `${on ? "bg-surface-2" : ""} outline-1 outline-dashed outline-accent/50 -outline-offset-1`
                      : on
                        ? "bg-surface-2"
                        : ""
                }`}
              >
                {p.id === "liked" ? (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xs bg-accent-soft text-accent">
                    <Icon name="heart-filled" size={20} />
                  </span>
                ) : (
                  <Collage ids={p.coverTrackIds} size={40} rounded="rounded-xs" />
                )}
                {wide && <span className="min-w-0">
                  <span className="block truncate text-label">{name}</span>
                  <span className="block truncate text-caption text-fg-muted">
                    {p.kind === "smart" ? t("common.nav.smart") + " · " : ""}
                    {tn("common.songs", p.trackCount)}
                  </span>
                </span>}
              </button>
            );
            return (
              <CollectionContextMenu
                key={p.id}
                load={() => api<{ tracks: Track[] }>(`/api/playlists/${encodeURIComponent(p.id)}`).then((r) => r.tracks)}
                source={{ type: "playlist", id: p.id, name }}
                onOpen={() => navigate({ to: "/playlist/$id", params: { id: p.id } })}
              >
                <div>{wide ? row : <Tooltip content={name} side="right">{row}</Tooltip>}</div>
              </CollectionContextMenu>
            );
          })}
          {wide ? (
            <div className="mt-2 flex h-11 items-center px-3">
              <span className="truncate text-overline uppercase text-fg-subtle">{t("ui.follow.sidebar")}</span>
            </div>
          ) : (
            !!follows.data?.length && <div className="mx-3 my-2 h-px bg-line" />
          )}
          {follows.data?.length ? (
            follows.data.map((a) => <FollowedRow key={a.key} a={a} compact={!wide} active={samePath(pathname, `/artist/${a.name}`)} />)
          ) : wide && (
            <p className="px-3 pb-2 text-caption text-fg-subtle">{t("ui.follow.sidebarEmpty")}</p>
          )}
        </div>
        <div className={`mt-2 flex shrink-0 border-t border-line pt-2 ${wide ? "justify-end" : "justify-center"}`}>
          <IconButton
            icon="sidebar"
            label={t(wide ? "common.nav.collapse" : "common.nav.expand")}
            shortcut="Ctrl+B"
            aria-expanded={wide}
            onClick={toggleSidebar}
            size={20}
            className="!size-10"
          />
        </div>
      </section>
    </aside>
  );
}

function TopBar() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const qParam = useRouterState({ select: (s) => (s.location.search as { q?: string }).q ?? "" });
  const [q, setQ] = useState(qParam);
  useEffect(() => setQ(qParam), [qParam]);
  const timer = useRef<number | null>(null);
  const frame = useFrame((s) => s.custom);

  const go = (v: string, replace = true) =>
    navigate({ to: "/search", search: (prev: Record<string, unknown>) => ({ ...prev, q: v || undefined }), replace: pathname === "/search" && replace });

  return (
    <div className="sticky top-0 z-[10] hidden h-[var(--spacing-topbar)] items-center gap-2 bg-canvas/90 px-4 backdrop-blur lg:flex">
      <IconButton icon="chevron-left" label={t("common.nav.backBtn")} onClick={() => history.back()} size={20} className="size-9 bg-surface-1" />
      <IconButton icon="chevron-right" label={t("common.nav.forwardBtn")} onClick={() => history.forward()} size={20} className="size-9 bg-surface-1" />
      <form
        role="search"
        className="relative ml-2 w-full max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          go(q, false);
        }}
      >
        <Icon name="search" size={20} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted" />
        <input
          id="global-search"
          value={q}
          onChange={(e) => {
            const v = e.target.value;
            setQ(v);
            if (timer.current) clearTimeout(timer.current);
            timer.current = window.setTimeout(() => go(v), 250);
          }}
          placeholder={t("common.nav.searchPlaceholder")}
          aria-label={t("common.nav.search")}
          className="input peer h-11 w-full !rounded-full !pl-10 !pr-12"
        />
        <Kbd className="pointer-events-none absolute right-4 top-1/2 !h-6 !min-w-6 -translate-y-1/2 !text-[13px] peer-focus:opacity-0 peer-[:not(:placeholder-shown)]:opacity-0">/</Kbd>
      </form>
      {/* The desktop app has these in its title bar. */}
      {!frame && (
        <div className="ml-auto flex items-center gap-1">
          <HeaderLinks />
          <AccountChip />
          <LogoutButton />
        </div>
      )}
    </div>
  );
}

/** No connection: say so, and that only songs stored on this device play. */
function OfflineBanner() {
  const online = useOffline((s) => s.online);
  const enabled = useOffline((s) => s.enabled);
  const serverDown = useNet((n) => n.serverDown);
  const offline = !online || serverDown;
  // Closed by the user: stays closed until the connection comes back.
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!offline) setClosed(false);
  }, [offline]);
  if (!offline || closed) return null;
  return (
    <div
      role="status"
      className="fixed left-1/2 top-[calc(8px+env(safe-area-inset-top))] z-[70] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full bg-surface-3 py-1 pl-4 pr-1 text-body-sm shadow-float"
    >
      <Icon name="globe" size={16} className="shrink-0 text-warning" />
      <span className="min-w-0">{enabled ? t("ui.offline.onlyStored") : t("ui.offline.noConnection")}</span>
      <IconButton icon="close" label={t("common.close")} size={16} className="size-8 shrink-0" onClick={() => setClosed(true)} />
    </div>
  );
}

/** Tải về (with the number of active downloads) and Quản trị as header icons. */
export function HeaderLinks({ small = false }: { small?: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const jobs = useActiveJobs();
  const isAdmin = useMe().data?.user.role === "admin";
  return (
    <>
      {nav
        .filter((n) => n.header && (!n.admin || isAdmin))
        .map((n) => {
          const on = isActive(pathname, n.to);
          return (
            <Tooltip key={n.to} content={label(n.key)}>
              <Link
                to={n.to}
                aria-label={label(n.key)}
                aria-current={on ? "page" : undefined}
                className={`focus-ring state-layer relative flex ${small ? "size-8" : "size-10"} items-center justify-center rounded-full ${on ? "text-accent" : "text-fg-muted hover:text-fg"}`}
              >
                <Icon name={n.icon} size={small ? 18 : 22} />
                {n.to === "/downloads" && jobs > 0 && (
                  <span className="absolute -right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-fg-on-accent">{jobs}</span>
                )}
              </Link>
            </Tooltip>
          );
        })}
      <RoomButton small={small} />
    </>
  );
}

/** Who is signed in; links to Cài đặt. */
function AccountChip() {
  const me = useMe().data?.user;
  if (!me) return null;
  const label = me.name || me.email;
  return (
    <Link to="/settings" className="focus-ring state-layer flex h-9 max-w-56 items-center gap-2 rounded-full bg-surface-1 pl-1 pr-3" title={me.email}>
      <Avatar name={label} size={28} />
      <span className="truncate text-label">{label}</span>
      {me.role === "admin" && <span className="rounded-xs bg-accent-soft px-1.5 text-caption text-accent">Admin</span>}
    </Link>
  );
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const ch = (name.trim()[0] ?? "?").toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.45, background: `hsl(${h} 45% 42%)` }}
    >
      {ch}
    </span>
  );
}

/** Sign out and forget this browser's queue, so the next person starts fresh. */
export async function logout() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  engine.pause();
  localStorage.removeItem("rii-player");
  localStorage.removeItem("rii-pos");
  localStorage.removeItem("rii-uid");
  // This browser may be shared: forget the offline copies too.
  await clearStored().catch(() => {});
  navigator.serviceWorker?.controller?.postMessage({ type: "clear-api-cache" });
  location.href = "/";
}

export function LogoutButton() {
  const mode = useAppMode();
  if (mode === "local") return null;
  return <IconButton icon="logout" label={t("common.nav.logout")} size={20} onClick={logout} />;
}

/** Mobile: the app's name and logo (set by the admin), and the account. */
function MobileHeader({ innerRef }: { innerRef?: (el: HTMLElement | null) => void }) {
  const brand = useBranding();
  const me = useMe().data?.user;
  return (
    <header ref={innerRef} className="flex h-[calc(48px+env(safe-area-inset-top))] shrink-0 items-center gap-2 bg-canvas px-4 pt-[env(safe-area-inset-top)] md:hidden">
      <Link to="/" className="focus-ring flex min-w-0 items-center gap-2 rounded-control">
        <img src={brand.logoUrl} alt="" className="size-7 shrink-0 rounded-xs object-contain" />
        <span className="truncate text-title-3 tracking-tight">{brand.name}</span>
      </Link>
      <div className="ml-auto flex items-center gap-1">
        <HeaderLinks />
        {me && (
          <Link to="/settings" className="focus-ring rounded-full" aria-label={label("settings")}>
            <Avatar name={me.name || me.email} size={32} />
          </Link>
        )}
      </div>
    </header>
  );
}

/** Page header used by pages on mobile and desktop. */
export function PageHeader({ title, actions, children }: { title: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="px-4 pb-4 pt-2 md:px-6 md:pt-6 lg:pt-2">
      <div className="flex items-center gap-2">
        <h1 className="min-w-0 flex-1 truncate text-title-1">{title}</h1>
        {actions}
      </div>
      {children}
    </header>
  );
}
