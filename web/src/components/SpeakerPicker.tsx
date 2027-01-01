import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { hasOwnPicker, listSpeakers, openOwnPicker, pickSpeaker, speakersSupported, unlockSpeakers, useSpeaker, type Speaker } from "@/player/speaker";
import { t } from "@/i18n";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { toast } from "./ui/Toast";

/** "Chọn loa phát": a small arrow next to the volume icon, or a button in Settings. */
export function SpeakerPicker({ variant = "arrow" }: { variant?: "arrow" | "button" }) {
  const chosen = useSpeaker();
  const current = chosen.using ? chosen : { id: "", label: "" }; // what plays now
  const [list, setList] = useState<Speaker[] | null | undefined>(undefined); // undefined = loading, null = needs permission
  const [problem, setProblem] = useState("");
  if (!speakersSupported) return null;

  const load = () => {
    setProblem("");
    setList(undefined);
    listSpeakers().then(setList, () => setList(null));
  };
  const unlock = async () => {
    setProblem("");
    try {
      setList(await unlockSpeakers());
    } catch (e) {
      setProblem(t((e as Error).name === "NotFoundError" ? "sound.speaker.noMic" : "sound.speaker.denied"));
    }
  };
  const pick = (s: Speaker) => pickSpeaker(s).catch(() => toast(t("sound.speaker.failed"), "error"));
  const ownPicker = () =>
    openOwnPicker().catch((e: Error) => {
      if (e.name !== "NotAllowedError") toast(t("sound.speaker.failed"), "error"); // NotAllowed = closed the picker
    });

  const rows: Speaker[] = [{ id: "", label: "" }, ...(list ?? [])];
  // Chosen in the browser's own picker, so not in the list.
  if (current.id && !rows.some((s) => s.id === current.id)) rows.push({ id: current.id, label: current.label });

  return (
    <DropdownMenu.Root modal={false} onOpenChange={(o) => o && load()}>
      <DropdownMenu.Trigger asChild>
        {variant === "arrow" ? (
          <button
            type="button"
            aria-label={t("sound.speaker.choose")}
            title={t("sound.speaker.choose")}
            className={`vol-pick focus-ring state-layer inline-flex h-8 items-center justify-center rounded-full ${current.id ? "text-accent" : "text-fg-muted hover:text-fg"}`}
          >
            <Icon name="chevron-down" size={16} className="rotate-180" />
          </button>
        ) : (
          <Button icon="speaker" className="max-w-64">
            <span className="truncate">{current.id ? current.label : t("sound.speaker.system")}</span>
          </Button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" side={variant === "arrow" ? "top" : "bottom"} sideOffset={8} collisionPadding={8} className="menu-content z-[60] max-h-[60vh] w-80 max-w-[calc(100vw-16px)] overflow-y-auto">
          <DropdownMenu.Label className="px-3 py-2 text-overline uppercase text-fg-muted">{t("sound.speaker.title")}</DropdownMenu.Label>
          {list === undefined ? (
            <div className="flex justify-center py-3 text-fg-muted">
              <Icon name="loader" />
            </div>
          ) : (
            <>
              <DropdownMenu.RadioGroup value={current.id}>
                {rows.map((s) => {
                  const on = s.id === current.id;
                  return (
                    <DropdownMenu.RadioItem key={s.id} value={s.id} className="menu-item !h-auto py-2" onSelect={() => !on && void pick(s)}>
                      <Icon name={/head|ear|tai nghe|airpod|buds/i.test(s.label) ? "headphones" : "speaker"} size={20} className={on ? "text-accent" : "text-fg-muted"} />
                      <span className={`min-w-0 flex-1 whitespace-normal break-words ${on ? "text-accent" : ""}`}>
                        {s.id ? s.label : t("sound.speaker.system")}
                      </span>
                      {on && <Icon name="check" size={18} className="text-accent" />}
                    </DropdownMenu.RadioItem>
                  );
                })}
              </DropdownMenu.RadioGroup>
              {list === null &&
                (hasOwnPicker() ? (
                  <DropdownMenu.Item className="menu-item" onSelect={() => void ownPicker()}>
                    <Icon name="plus" size={20} className="text-fg-muted" />
                    {t("sound.speaker.other")}
                  </DropdownMenu.Item>
                ) : (
                  <>
                    <DropdownMenu.Item
                      className="menu-item"
                      onSelect={(e) => {
                        e.preventDefault(); // the list appears in this same popup
                        void unlock();
                      }}
                    >
                      <Icon name="plus" size={20} className="text-fg-muted" />
                      {t("sound.speaker.show")}
                    </DropdownMenu.Item>
                    <p className="px-3 pb-2 pt-1 text-caption text-fg-muted" role={problem ? "alert" : undefined}>
                      {problem || t("sound.speaker.why")}
                    </p>
                  </>
                ))}
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
