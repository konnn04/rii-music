import { ContextMenu } from "radix-ui";
import type { ReactNode } from "react";
import { api, type Track } from "@/lib/api";
import { useIsFollowing, useToggleFollow } from "@/lib/follows";
import { usePlayer, type Source } from "@/player/store";
import { openDialog } from "./dialogs";
import { Icon, type IconName } from "./ui/Icon";
import { toast } from "./ui/Toast";
import { t, tn } from "@/i18n";

export type ExtraItem = { icon: IconName; label: string; run: () => void; danger?: boolean };

/** Right-click (and touch long-press) menu for things that are neither a library song nor a list of them. */
export function ExtraContextMenu({ items, children }: { items: ExtraItem[]; children: ReactNode }) {
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu-content">
          <Extras items={items} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function Extras({ items }: { items: ExtraItem[] }) {
  return items.map((x) => (
    <ContextMenu.Item key={x.label} className={`menu-item ${x.danger ? "!text-danger" : ""}`} onSelect={x.run}>
      <Icon name={x.icon} size={20} className={x.danger ? "" : "text-fg-muted"} />
      {x.label}
    </ContextMenu.Item>
  ));
}

/** Menu of an artist: their songs in the library (when there are any), their page, follow. */
export function ArtistContextMenu({ name, image, inLibrary, onOpen, children }: { name: string; image?: string; inLibrary: boolean; onOpen?: () => void; children: ReactNode }) {
  const following = useIsFollowing(name);
  const follow = useToggleFollow();
  const extra: ExtraItem[] = [
    { icon: following ? "close" : "plus", label: t(following ? "ui.follow.unfollow" : "ui.follow.follow"), run: () => follow.mutate({ name, image, follow: !following }) },
  ];
  if (!inLibrary) return <ExtraContextMenu items={onOpen ? [{ icon: "chevron-right", label: t("ui.menu.open"), run: onOpen }, ...extra] : extra}>{children}</ExtraContextMenu>;
  return (
    <CollectionContextMenu
      load={() => api<{ tracks: Track[] }>(`/api/artist?name=${encodeURIComponent(name)}`).then((r) => r.tracks)}
      source={{ type: "artist", id: name, name }}
      onOpen={onOpen}
      extra={extra}
    >
      {children}
    </CollectionContextMenu>
  );
}

/** Right-click (and touch long-press) menu for album, artist, playlist and mix cards. */
export function CollectionContextMenu({
  load,
  source,
  children,
  openLabel,
  onOpen,
  extra,
}: {
  load: () => Promise<Track[]>;
  source: Source;
  children: ReactNode;
  openLabel?: string;
  onOpen?: () => void;
  extra?: ExtraItem[];
}) {
  const run = async (fn: (tracks: Track[]) => void) => {
    try {
      const tracks = await load();
      if (!tracks.length) {
        toast(t("ui.menu.empty"));
        return;
      }
      fn(tracks);
    } catch (err) {
      toast((err as Error)?.message || t("common.error"), "error");
    }
  };

  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu-content">
          <ContextMenu.Item
            className="menu-item"
            onSelect={() => void run((tracks) => usePlayer.getState().playList(tracks, 0, source, { shuffle: false }))}
          >
            <Icon name="play" size={20} className="text-fg-muted" />
            {t("ui.menu.play")}
          </ContextMenu.Item>
          <ContextMenu.Item
            className="menu-item"
            onSelect={() => void run((tracks) => usePlayer.getState().playList(tracks, -1, source, { shuffle: true }))}
          >
            <Icon name="shuffle" size={20} className="text-fg-muted" />
            {t("ui.menu.shuffle")}
          </ContextMenu.Item>
          <ContextMenu.Item
            className="menu-item"
            onSelect={() =>
              void run((tracks) => {
                usePlayer.getState().playNext(tracks);
                toast(tn("ui.menu.addedNext", tracks.length));
              })
            }
          >
            <Icon name="queue" size={20} className="text-fg-muted" />
            {t("ui.menu.playNext")}
          </ContextMenu.Item>
          <ContextMenu.Item
            className="menu-item"
            onSelect={() =>
              void run((tracks) => {
                usePlayer.getState().addToQueue(tracks);
                toast(tn("ui.menu.addedQueue", tracks.length));
              })
            }
          >
            <Icon name="plus" size={20} className="text-fg-muted" />
            {t("ui.menu.addToQueue")}
          </ContextMenu.Item>
          <ContextMenu.Item
            className="menu-item"
            onSelect={() => void run((tracks) => openDialog({ kind: "addToPlaylist", trackIds: tracks.map((tr) => tr.id) }))}
          >
            <Icon name="playlist-add" size={20} className="text-fg-muted" />
            {t("ui.menu.addToPlaylist")}
          </ContextMenu.Item>
          {onOpen && (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-line" />
              <ContextMenu.Item className="menu-item" onSelect={onOpen}>
                <Icon name="chevron-right" size={20} className="text-fg-muted" />
                {openLabel ?? t("ui.menu.open")}
              </ContextMenu.Item>
            </>
          )}
          {extra && <Extras items={extra} />}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
