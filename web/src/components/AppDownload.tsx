import { useEffect, useState } from "react";
import { useAppDownload, type AppDownload } from "@/lib/appDownload";
import { useBranding } from "@/lib/branding";
import { useSupport } from "@/components/Feedback";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { notify } from "@/components/ui/Toast";
import { t } from "@/i18n";

// Offers the desktop app to people using the web app on a computer.

const KEY = "rii-app-prompt"; // when to ask again (Unix ms), or "never"; per browser, like the app itself
const LATER = 14 * 24 * 60 * 60_000;

const mayAsk = () => {
  try {
    const v = localStorage.getItem(KEY);
    return v !== "never" && Date.now() >= Number(v ?? 0);
  } catch {
    return false; // could not remember a "no"
  }
};
const remember = (v: string) => {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* storage is full or blocked */
  }
};
const installed = () => window.matchMedia("(display-mode: standalone)").matches;

/** One link per file: a Mac whose chip the browser hides gets both. */
export function AppDownloadLinks({ app, primary, onPick }: { app: AppDownload; primary?: boolean; onPick?: () => void }) {
  const look = primary ? "bg-accent text-fg-on-accent hover:bg-accent-hover" : "state-layer bg-surface-2 text-fg";
  return (
    <>
      {app.files.map((f) => (
        <a
          key={f.key}
          href={f.url}
          rel="noreferrer"
          className={`focus-ring inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-control px-3 text-label ${look}`}
          onClick={() => {
            remember("never");
            notify({ title: t("appDownload.started"), text: `${t("appDownload.connect", { url: location.origin })} ${t(`appDownload.first.${app.os}`)}`, icon: "download", duration: 20_000 });
            onPick?.();
          }}
        >
          <Icon name="download" size={18} />
          {t(`appDownload.get.${app.files.length > 1 ? f.key : app.os}`)}
        </a>
      ))}
    </>
  );
}

/** A small card, a little after opening. Waits for its turn when the feedback card is due. */
export function AppDownloadPrompt() {
  const app = useAppDownload();
  const support = useSupport();
  const brand = useBranding();
  const [show, setShow] = useState(false);
  const clear = !!app && !!support && !support.due;
  useEffect(() => {
    if (!clear || !mayAsk() || installed()) return;
    const id = window.setTimeout(() => mayAsk() && setShow(true), 10_000);
    return () => clearTimeout(id);
  }, [clear]);
  if (!show || !clear) return null;
  const close = (v: string) => {
    remember(v);
    setShow(false);
  };
  const later = () => close(String(Date.now() + LATER));
  return (
    <section
      aria-label={t("appDownload.ask", { name: brand.name })}
      className={`fixed inset-x-3 bottom-[calc(var(--spacing-tabbar)+var(--spacing-miniplayer)+16px+env(safe-area-inset-bottom))] z-[45] rounded-card bg-surface-3 p-4 shadow-float animate-[fade-in_200ms_ease-out] md:inset-x-auto md:bottom-28 md:right-6 ${app.files.length > 1 ? "md:w-[410px]" : "md:w-[360px]"}`}
    >
      <div className="flex items-start gap-3">
        <img src={brand.logoUrl} alt="" className="size-10 shrink-0 rounded-xs object-contain" />
        <div className="min-w-0 flex-1">
          <h2 className="text-label">{t("appDownload.ask", { name: brand.name })}</h2>
          <p className="mt-0.5 text-body-sm text-fg-muted">{t(`appDownload.why.${app.os}`)}</p>
        </div>
        <IconButton icon="close" size={18} label={t("appDownload.later")} className="-mr-2 -mt-2 !size-9" onClick={later} />
      </div>
      {app.files.length > 1 && <p className="mt-2 text-caption text-fg-muted">{t("appDownload.whichMac")}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost" className="-ml-3 mr-auto !text-fg-muted" onClick={() => close("never")}>
          {t("appDownload.never")}
        </Button>
        <AppDownloadLinks app={app} primary onPick={() => setShow(false)} />
      </div>
    </section>
  );
}
