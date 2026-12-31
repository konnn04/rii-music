import { useEffect, useRef, useState } from "react";
import type { PlayerTheme } from "@/lib/api";
import { useSaveSettings, useSettings } from "@/lib/queries";
import { usePlayerPrefs, useSetPrefs } from "@/lyrics/words";
import { t } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Tip } from "@/components/ui/Tips";
import { toast } from "@/components/ui/Toast";
import { checkTheme } from "./css";
import { useStudio } from "./state";
import { BUILTIN, themeCSS } from "./themes";

const MAX_CSS = 32 * 1024; // the server's limit
const MAX_THEMES = 12;

/** Built-in and own themes of the full player; with `editor`, own ones can be written here. */
export function ThemePicker({ editor = false }: { editor?: boolean }) {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  const own = useSettings().data?.playerThemes ?? [];
  const save = useSaveSettings();
  const file = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const name = (id: string) => (id.startsWith("custom:") ? (own.find((x) => "custom:" + x.id === id)?.name ?? "") : t(`studio.themes.${id}`));
  const add = (themeName: string, css: string) => {
    if (own.length >= MAX_THEMES) return toast(t("studio.css.tooMany", { n: MAX_THEMES }), "error");
    const theme: PlayerTheme = { id: Date.now().toString(36), name: themeName.slice(0, 60), css };
    save.mutate({ playerThemes: [...own, theme], player: { ...p, theme: "custom:" + theme.id } });
    if (editor) setEditing(theme.id);
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_CSS) return toast(t("studio.css.tooLong"), "error");
    const css = await f.text();
    const c = checkTheme(css);
    if (c.error) return toast(t("studio.css.invalid"), "error");
    if (c.removed) toast(t("studio.css.removed", { n: c.removed }));
    add(f.name.replace(/(\.rii)?\.css$/i, "") || t("studio.css.newName"), css);
  };
  const edited = own.find((x) => x.id === editing);

  return (
    <div className="py-4">
      <div role="radiogroup" aria-label={t("studio.themes.title")} className={`grid gap-2 ${editor ? "grid-cols-3" : "grid-cols-3 md:grid-cols-6"}`}>
        {[...BUILTIN.map((b) => ({ id: b.id, preview: b.preview })), ...own.map((o) => ({ id: "custom:" + o.id, preview: "" }))].map((b) => {
          const on = p.theme === b.id;
          return (
            <button
              key={b.id}
              role="radio"
              aria-checked={on}
              onClick={() => {
                set({ theme: b.id });
                if (editing) {
                  setEditing(null);
                  useStudio.setState({ draft: null });
                }
              }}
              className="focus-ring group flex flex-col gap-1.5 rounded-control text-left"
            >
              <span
                className={`relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-control bg-surface-3 ring-inset transition-shadow ${on ? "ring-2 ring-accent" : "ring-1 ring-line group-hover:ring-fg-subtle"}`}
                style={b.preview ? { background: b.preview } : undefined}
              >
                {!b.preview && <Icon name="code" size={24} className="text-fg-muted" />}
                {on && (
                  <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-accent text-fg-on-accent">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </span>
              <span className="truncate text-caption">{name(b.id)}</span>
            </button>
          );
        })}
      </div>
      {editor && !edited && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {p.theme.startsWith("custom:") ? (
            <Button size="sm" icon="code" onClick={() => setEditing(p.theme.slice(7))}>
              {t("studio.css.edit")}
            </Button>
          ) : (
            <Button
              size="sm"
              icon="code"
              onClick={() => add(p.theme === "default" ? t("studio.css.newName") : t("studio.css.copyName", { name: name(p.theme) }), themeCSS(p.theme, own) || STARTER)}
            >
              {t("studio.css.copy")}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="upload" onClick={() => file.current?.click()}>
            {t("studio.css.import")}
          </Button>
          <Tip label={t("studio.css.edit")}>{t("studio.css.tip")}</Tip>
          <input ref={file} type="file" accept=".css,text/css" hidden onChange={(e) => {
            void importFile(e.target.files?.[0]);
            e.target.value = "";
          }} />
        </div>
      )}
      {editor && edited && <Editor key={edited.id} theme={edited} all={own} onClose={() => setEditing(null)} />}
    </div>
  );
}

const STARTER = `/* .rp = the whole player. Try: */
.rp {
  --np-accent: #ffb86b;
  --lyric-on: #fff4e6;
}
.rp-disc {
  border-radius: 50%;
}
.rp-title {
  letter-spacing: -0.04em;
}
`;

const HOOKS = [
  [".rp", "studio.css.hook.root"],
  [".rp-backdrop", "studio.css.hook.backdrop"],
  [".rp-art · .rp-disc · .rp-cover", "studio.css.hook.art"],
  [".rp-arm · .rp-deco", "studio.css.hook.deco"],
  [".rp-wave", "studio.css.hook.wave"],
  [".rp-title · .rp-artist", "studio.css.hook.title"],
  [".rp-line[data-state]", "studio.css.hook.line"],
  [".rp-romaji · .rp-translation", "studio.css.hook.sub"],
  ["--beat · --energy · --progress · --clock", "studio.css.hook.vars"],
  ["--cover · --np-accent", "studio.css.hook.colors"],
  ["--lyric-on · --lyric-off · --lyric-glow", "studio.css.hook.lyric"],
];

/** Live CSS editor: what is typed shows at once, and is kept only when saved. */
function Editor({ theme, all, onClose }: { theme: PlayerTheme; all: PlayerTheme[]; onClose: () => void }) {
  const p = usePlayerPrefs();
  const save = useSaveSettings();
  const [name, setName] = useState(theme.name);
  const [css, setCss] = useState(theme.css);
  const [help, setHelp] = useState(false);
  const check = checkTheme(css);
  const tooLong = new Blob([css]).size > MAX_CSS;

  useEffect(() => {
    const id = window.setTimeout(() => useStudio.setState({ draft: css }), 200);
    return () => clearTimeout(id);
  }, [css]);
  useEffect(() => () => useStudio.setState({ draft: null }), []);

  const store = () => {
    save.mutate(
      { playerThemes: all.map((x) => (x.id === theme.id ? { ...x, name: name.trim() || theme.name, css } : x)) },
      { onSuccess: () => toast(t("studio.css.saved"), "success"), onError: (e) => toast((e as Error).message, "error") },
    );
    onClose();
  };
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([css], { type: "text/css" }));
    a.download = `${(name || "theme").replace(/[\\/:*?"<>|]+/g, "-")}.rii.css`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-card bg-surface-2 p-3">
      <input className="input h-10 text-body-sm" value={name} maxLength={60} aria-label={t("studio.css.name")} onChange={(e) => setName(e.target.value)} />
      <textarea
        value={css}
        spellCheck={false}
        aria-label="CSS"
        onChange={(e) => setCss(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Tab" || e.shiftKey) return;
          e.preventDefault();
          const el = e.currentTarget;
          el.setRangeText("  ", el.selectionStart, el.selectionEnd, "end");
          setCss(el.value);
        }}
        className="input min-h-72 w-full resize-y whitespace-pre font-mono !text-[12px] leading-5"
      />
      {(check.error || tooLong || check.removed > 0) && (
        <p role="alert" className="text-caption text-warning">
          {tooLong ? t("studio.css.tooLong") : check.error ? t("studio.css.invalid") : t("studio.css.removed", { n: check.removed })}
        </p>
      )}
      <button className="focus-ring self-start rounded-xs text-caption text-accent hover:underline" aria-expanded={help} onClick={() => setHelp(!help)}>
        {t("studio.css.hooks")}
      </button>
      {help && (
        <dl className="grid gap-1 text-caption">
          {HOOKS.map(([sel, key]) => (
            <div key={sel}>
              <dt className="font-mono text-fg">{sel}</dt>
              <dd className="text-fg-muted">{t(key)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={tooLong} onClick={store}>
          {t("common.save")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" variant="ghost" icon="download" onClick={download}>
          {t("studio.css.export")}
        </Button>
        <Button
          size="sm"
          variant="danger"
          icon="trash"
          className="ml-auto"
          onClick={() => {
            if (!window.confirm(t("studio.css.deleteConfirm", { name: theme.name }))) return;
            save.mutate({ playerThemes: all.filter((x) => x.id !== theme.id), player: { ...p, theme: "default" } });
            onClose();
          }}
        >
          {t("common.delete")}
        </Button>
      </div>
    </div>
  );
}
