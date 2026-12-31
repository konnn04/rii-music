import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "@/lib/api";
import { useBranding } from "@/lib/branding";
import { queryClient } from "@/lib/queries";
import { t } from "@/i18n";
import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Segmented } from "@/components/ui/form";
import { Icon } from "@/components/ui/Icon";
import { toast } from "@/components/ui/Toast";

type Support = { feedback: boolean; due: boolean; donateUrl: string };
type Kind = "idea" | "bug" | "other";

/** What the server's environment turned on: feedback (a webhook) and the donate link. */
export const useSupport = () => useQuery({ queryKey: ["support"], queryFn: () => api<Support>("/api/support"), staleTime: Infinity, retry: 1 }).data;

const useFeedback = create<{ open: boolean; rating: number }>(() => ({ open: false, rating: 0 }));
export const openFeedback = (rating = 0) => useFeedback.setState({ open: true, rating });

const settled = () => queryClient.setQueryData<Support>(["support"], (s) => s && { ...s, due: false });

export function DonateLink({ url, primary }: { url: string; primary?: boolean }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={`focus-ring inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-control px-3 text-label ${primary ? "bg-accent text-fg-on-accent hover:bg-accent-hover" : "state-layer bg-surface-2 text-fg"}`}
    >
      <Icon name="coffee" size={18} />
      {t("support.donate")}
    </a>
  );
}

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div role="radiogroup" aria-label={t("support.rating")} className="flex">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={t("support.stars", { n })}
          onClick={() => onChange(n)}
          className={`focus-ring flex size-11 items-center justify-center rounded-full transition-colors duration-fast ${n <= value ? "text-accent" : "text-fg-subtle hover:text-fg-muted"}`}
        >
          <Icon name={n <= value ? "star-filled" : "star"} size={26} />
        </button>
      ))}
    </div>
  );
}

/** Asks once, some hours of listening in: a small card that leaves the music alone. */
export function FeedbackPrompt() {
  const due = useSupport()?.due;
  const open = useFeedback((s) => s.open);
  const brand = useBranding();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!due) return;
    const id = window.setTimeout(() => setReady(true), 30_000); // not in the way of what the app was opened for
    return () => clearTimeout(id);
  }, [due]);
  const later = (forever: boolean) => {
    settled();
    void api("/api/support/snooze", { method: "POST", json: { forever } }).catch(() => {});
  };
  return (
    <>
      {open && <FeedbackDialog />}
      {due && ready && !open && (
        <section
          aria-label={t("support.ask", { name: brand.name })}
          className="fixed inset-x-3 bottom-[calc(var(--spacing-tabbar)+var(--spacing-miniplayer)+16px+env(safe-area-inset-bottom))] z-[45] rounded-card bg-surface-3 p-4 shadow-float animate-[fade-in_200ms_ease-out] md:inset-x-auto md:bottom-28 md:right-6 md:w-[340px]"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 pt-1">
              <h2 className="text-label">{t("support.ask", { name: brand.name })}</h2>
              <p className="mt-0.5 text-body-sm text-fg-muted">{t("support.askHint")}</p>
            </div>
            <IconButton icon="close" size={18} label={t("support.later")} className="-mr-2 -mt-2 !size-9" onClick={() => later(false)} />
          </div>
          <div className="-ml-2.5 mt-1">
            <Stars value={0} onChange={openFeedback} />
          </div>
          <div className="mt-1 flex justify-between gap-2">
            <Button size="sm" variant="ghost" className="-ml-3 !text-fg-muted" onClick={() => later(true)}>
              {t("support.never")}
            </Button>
            <Button size="sm" variant="ghost" className="-mr-3" onClick={() => later(false)}>
              {t("support.later")}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}

function FeedbackDialog() {
  const donateUrl = useSupport()?.donateUrl;
  const [rating, setRating] = useState(useFeedback.getState().rating);
  const [kind, setKind] = useState<Kind>("idea");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const send = useMutation({
    mutationFn: () => api("/api/support/feedback", { method: "POST", json: { rating, kind, message, contact } }),
    onSuccess: settled,
    onError: (e) => toast((e as Error).message, "error"),
  });
  const close = () => useFeedback.setState({ open: false, rating: 0 });
  const empty = !rating && !message.trim();
  if (send.isSuccess)
    return (
      <Dialog open onOpenChange={(o) => !o && close()} title={t("support.thanks")} description={t(donateUrl ? "support.thanksDonate" : "support.thanksHint")}>
        <div className="flex justify-end gap-2 pb-2">
          <Button size="sm" onClick={close}>
            {t("common.close")}
          </Button>
          {donateUrl && <DonateLink url={donateUrl} primary />}
        </div>
      </Dialog>
    );
  return (
    <Dialog open onOpenChange={(o) => !o && close()} title={t("support.title")} description={t("support.privacy")}>
      <form
        className="flex flex-col gap-4 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!empty) send.mutate();
        }}
      >
        <div className="-ml-2">
          <Stars value={rating} onChange={setRating} />
        </div>
        <Segmented
          label={t("support.kind")}
          value={kind}
          options={[
            ["idea", t("support.idea")],
            ["bug", t("support.bug")],
            ["other", t("support.other")],
          ]}
          onChange={(v) => setKind(v as Kind)}
        />
        <textarea className="input min-h-28 w-full resize-y py-2 text-body-sm" maxLength={2000} value={message} aria-label={t("support.message")} placeholder={t("support.message")} onChange={(e) => setMessage(e.target.value)} />
        <input className="input h-10 text-body-sm" maxLength={200} value={contact} aria-label={t("support.contact")} placeholder={t("support.contact")} onChange={(e) => setContact(e.target.value)} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={send.isPending} disabled={empty}>
            {t("support.send")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
