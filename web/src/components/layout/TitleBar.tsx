import { useEffect, type ReactNode } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { DropdownMenu } from "radix-ui";
import { useKaraoke, openKaraoke } from "@/karaoke/store";
import { useBranding } from "@/lib/branding";
import { toggleMiniPlayer, useAppMode } from "@/lib/desktop";
import { frameCmd, initFrame, useFrame } from "@/lib/frame";
import { useMe } from "@/lib/queries";
import { usePlayer } from "@/player/store";
import { openStudioPanel } from "@/studio/state";
import { t } from "@/i18n";
import { SleepButton } from "../SleepButton";
import { SoundButton } from "../SoundButton";
import { IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { Avatar, HeaderLinks, logout } from "./AppShell";

/**
 * The desktop window's own frame: name, a strip to drag the window by,
 * utilities that unfold on hover, the account, and minimise / maximise / close.
 */
export function TitleBar({ signedIn }: { signedIn: boolean }) {
  const { custom, maximized } = useFrame();
  const brand = useBranding();
  const player = usePlayer((s) => s.lyricsFull);
  const karaoke = useKaraoke((s) => s.open);
  useEffect(initFrame, []);
  if (!custom) return null;
  const over = player || karaoke; // the full player shows through
  return (
    <div
      className={`fixed inset-x-0 top-0 z-[65] flex h-[var(--titlebar-h)] select-none items-center ${over ? "text-white" : "bg-canvas text-fg"}`}
      data-over={over ? "" : undefined}
      onMouseDown={(e) => {
        // Anything that isn't a control moves the window; a double click maximises.
        if (e.button !== 0 || (e.target as HTMLElement).closest("button, a, input, [role=menu], [role=dialog]") || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        frameCmd(e.detail === 2 ? "maximize" : "drag");
      }}
    >
      <div className={`flex min-w-0 items-center gap-2 pl-3 ${over ? "opacity-70" : ""}`}>
        <img src={brand.logoUrl} alt="" className="size-[18px] rounded-xs object-contain" draggable={false} />
        <span className="truncate text-caption">{brand.name}</span>
      </div>
      <div className="flex-1" />
      {signedIn && !over && <Utilities />}
      <div className="ml-2 flex h-full">
        <FrameButton icon="minimize" label={t("titlebar.minimize")} onClick={() => frameCmd("minimize")} />
        <FrameButton icon={maximized ? "restore" : "maximize"} label={t(maximized ? "titlebar.restore" : "titlebar.maximize")} onClick={() => frameCmd("maximize")} />
        <FrameButton icon="close" label={t("titlebar.close")} onClick={() => frameCmd("close")} danger />
      </div>
    </div>
  );
}

function FrameButton({ icon, label, onClick, danger }: { icon: IconName; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      tabIndex={-1}
      onClick={onClick}
      className={`flex h-full w-[46px] items-center justify-center transition-colors duration-fast ${danger ? "hover:bg-[#e81123] hover:text-white" : "hover:bg-fg/10"}`}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

/** Tools that slide out while the pointer (or the keyboard) is on the cluster. */
function Utilities() {
  return (
    <div className="group/util flex items-center rounded-full transition-colors duration-base focus-within:bg-surface-1 hover:bg-surface-1">
      <div className="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,opacity] duration-300 ease-out group-focus-within/util:grid-cols-[1fr] group-focus-within/util:opacity-100 group-hover/util:grid-cols-[1fr] group-hover/util:opacity-100">
        <div className="flex min-w-0 items-center overflow-hidden pl-1">
          <Tool icon="palette" label={t("studio.title")} onClick={() => openStudioPanel(true)} />
          <Tool icon="mic" label={t("karaoke.open")} onClick={() => openKaraoke(true)} />
          <SoundButton size={18} className="!size-8" />
          <SleepButton size={18} className="!size-8" />
          <Tool icon="panel-right" label={t("studio.mini")} onClick={() => void toggleMiniPlayer()} />
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-line" />
        </div>
      </div>
      <Icon name="chevron-left" size={16} className="mx-1 text-fg-subtle transition-[width,opacity] duration-base group-focus-within/util:w-0 group-focus-within/util:opacity-0 group-hover/util:w-0 group-hover/util:opacity-0" />
      <HeaderLinks small />
      <AccountMenu />
    </div>
  );
}

function Tool({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return <IconButton icon={icon} label={label} size={18} className="!size-8" onClick={onClick} />;
}

function AccountMenu() {
  const me = useMe().data?.user;
  const navigate = useNavigate();
  const local = useAppMode() === "local";
  const onSettings = useRouterState({ select: (s) => s.location.pathname === "/settings" });
  if (!me) return null;
  const name = me.name || me.email;
  const go = (tab?: string) => void navigate({ to: "/settings", search: { tab } });
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button aria-label={t("titlebar.account")} className={`focus-ring flex h-8 items-center gap-1 rounded-full pl-1 pr-1.5 hover:bg-fg/10 ${onSettings ? "bg-accent-soft" : ""}`}>
          <Avatar name={name} size={24} />
          <Icon name="chevron-down" size={14} className="text-fg-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8} className="menu-content w-60">
          {!local && (
            <div className="px-3 py-2">
              <div className="truncate text-label">{name}</div>
              <div className="truncate text-caption text-fg-muted">{me.email}</div>
            </div>
          )}
          <Item icon="settings" onSelect={() => go()}>
            {t("common.nav.settings")}
          </Item>
          <Item icon="palette" onSelect={() => go("look")}>
            {t("settings.tabs.look")}
          </Item>
          <Item icon="lyrics" onSelect={() => go("lyrics")}>
            {t("settings.tabs.lyrics")}
          </Item>
          <Item icon="keyboard" onSelect={() => go("about")}>
            {t("settings.shortcuts.title")}
          </Item>
          {!local && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              <Item icon="logout" onSelect={() => void logout()}>
                {t("common.nav.logout")}
              </Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Item({ icon, onSelect, children }: { icon: IconName; onSelect: () => void; children: ReactNode }) {
  return (
    <DropdownMenu.Item className="menu-item" onSelect={onSelect}>
      <Icon name={icon} size={18} className="text-fg-muted" />
      {children}
    </DropdownMenu.Item>
  );
}
