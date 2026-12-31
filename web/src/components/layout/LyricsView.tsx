import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Lyrics } from "@/lib/api";
import { queryClient, useLyrics } from "@/lib/queries";
import { useViewTime, useViewTrack, ctl } from "@/player/view";
import { activeIndex, mainLines, parseLRC, useFxName, useActiveWords, usePlayerPrefs, useSetPrefs, useSubLines, type SubLines } from "@/lyrics/words";
import { SungLine } from "@/lyrics/SungLine";
import { openStudioPanel, useStudio } from "@/studio/state";
import { fmtTime } from "@/lib/format";
import { t } from "@/i18n";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon, type IconName } from "../ui/Icon";
import { Tooltip } from "../ui/Tooltip";
import { toast } from "../ui/Toast";
import { useNet } from "@/player/net";

/** The synced line playing now (for the cover view), or null. */
export function useLyricLine(): string | null {
  const track = useViewTrack(); // the song on the bar: this device or the one being remote-controlled
  const { data } = useLyrics(track?.id);
  const { main } = useSubLines(track?.id, data);
  const lines = useMemo(() => (data?.synced ? mainLines(parseLRC(data.synced), main) : []), [data?.synced, main]);
  const { position } = useViewTime();
  if (!lines.length) return null;
  const i = activeIndex(lines, position + (data?.offsetMs ?? 0) / 1000);
  return i >= 0 ? lines[i].text || "♪" : null;
}

/** One line over the full-size video, sung word by word like the lyrics beside the artwork. */
export function VideoCaption() {
  const track = useViewTrack();
  const { data } = useLyrics(track?.id);
  const sub = useSubLines(track?.id, data);
  const lines = useMemo(() => (data?.synced ? mainLines(parseLRC(data.synced), sub.main) : []), [data?.synced, sub.main]);
  const { position } = useViewTime();
  const offsetSec = (data?.offsetMs ?? 0) / 1000;
  const i = activeIndex(lines, position + offsetSec);
  const words = useActiveWords(track?.id, data, lines, i);
  const fx = useFxName();
  if (!lines[i]?.text) return null;
  return (
    <p className="rp-caption" key={i}>
      <SungLine words={words} text={lines[i].text} fx={fx} offsetSec={offsetSec} />
      <Under sub={sub} i={i} orig={lines[i].orig} />
    </p>
  );
}

type Tab = "offset" | "search" | "paste";

/** Synced lyrics: the current line follows the singer, others dim; auto-scroll; tap a line to seek there. */
export function LyricsView({ size = "md", className = "" }: { size?: "md" | "lg"; className?: string }) {
  const track = useViewTrack(); // the song on the bar: this device or the one being remote-controlled
  const { data, isLoading, isError, refetch } = useLyrics(track?.id);
  const sub = useSubLines(track?.id, data);
  const serverDown = useNet((n) => n.serverDown);
  const offline = serverDown || !navigator.onLine;
  const [picked, setTools] = useState<Tab | null>(null);
  const asked = useStudio((s) => s.lyricsTools) && size === "lg";

  if (!track) return <Center>{t("player.lyrics.nothingPlaying")}</Center>;
  if (isLoading)
    return (
      <Center>
        <Icon name="loader" size={28} />
        <span>{t("player.lyrics.looking")}</span>
      </Center>
    );
  if (isError && offline)
    return (
      <Center>
        <Icon name="lyrics" size={28} />
        <span>{t("player.lyrics.offline")}</span>
      </Center>
    );
  if (isError)
    return (
      <Center>
        <span>{t("player.lyrics.sourceDown")}</span>
        <Button size="sm" icon="retry" onClick={() => refetch()}>
          {t("common.retry")}
        </Button>
      </Center>
    );

  const empty = !data || data.source === "none" || (!data.synced && !data.plain);
  const tools = picked ?? (asked ? (empty ? "search" : "offset") : null);
  const closeTools = () => {
    setTools(null);
    useStudio.setState({ lyricsTools: false });
  };
  let body;
  if (empty) {
    body = (
      // Just say so; the search / paste tools open on demand.
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-6 text-center text-np-fg-muted">
        <Icon name="lyrics" size={36} />
        <span className="text-body">{t("player.lyrics.none")}</span>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" icon="search" onClick={() => setTools("search")}>
            {t("player.lyrics.find")}
          </Button>
          <Button size="sm" variant="ghost" icon="clipboard" onClick={() => setTools("paste")}>
            {t("player.lyrics.paste")}
          </Button>
        </div>
      </div>
    );
  } else if (data.synced) {
    body = <Synced trackId={track.id} lyrics={data} size={size} sub={sub} />;
  } else {
    body = (
      <div className={`rp-scroll h-full overflow-y-auto px-6 py-8 ${size === "lg" ? "text-lyric-sm" : "text-title-3"} text-fg`}>
        <p className="mb-6 text-caption uppercase tracking-wider text-np-fg-muted">{t("player.lyrics.unsynced")}</p>
        {data.plain.split(/\r?\n/).map((l, i) => (
          <div key={i} className="rp-line min-h-[1.2em] py-0.5">
            {sub.main?.[i] || l}
            <Under sub={sub} i={i} orig={sub.main?.[i] ? l : undefined} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={`relative flex h-full min-h-0 flex-col ${className}`}>
      {!empty && <LyricsBar sub={sub} onTools={size === "lg" ? undefined : () => setTools("offset")} />}
      <div className="min-h-0 flex-1">{body}</div>
      {tools && <LyricsTools tab={tools} setTab={setTools} lyrics={data} onClose={closeTools} />}
    </div>
  );
}

/**
 * Lyric buttons: translation, romaji, look, timing / other lyrics. The full
 * player has them in its own menu (no `onTools`): only the translation's state shows.
 */
function LyricsBar({ sub, onTools }: { sub: SubLines; onTools?: () => void }) {
  const p = usePlayerPrefs();
  const set = useSetPrefs();
  if (!onTools && !sub.error && !sub.loading) return null;
  return (
    <div className="rp-lyrics-bar relative z-[1] flex shrink-0 items-center justify-end gap-1 px-3 pt-2">
      {sub.error && (
        <button className="focus-ring mr-auto flex min-w-0 items-center gap-1.5 rounded-full bg-black/25 px-3 py-1.5 text-left text-caption text-warning" onClick={sub.retry} title={t("common.retry")}>
          <Icon name="alert" size={14} />
          <span className="line-clamp-2 min-w-0">{sub.error}</span>
          <Icon name="retry" size={14} />
        </button>
      )}
      {sub.loading && !sub.error && <Icon name="loader" size={16} className="mr-1 text-np-fg-muted" />}
      {onTools && (
        <div className="np-reveal flex gap-1">
          <Pill icon="translate" label={t(p.translate ? "studio.translateOff" : "studio.translateOn")} on={p.translate} onClick={() => set({ translate: !p.translate })} />
          {sub.japanese && (
            <Pill label={t(p.romaji ? "studio.romajiOff" : "studio.romajiOn")} on={p.romaji} onClick={() => set({ romaji: !p.romaji })}>
              あA
            </Pill>
          )}
          <Pill icon="sparkles" label={t("studio.open")} onClick={() => openStudioPanel()} />
          <Pill icon="sliders" label={t("player.lyrics.tools")} onClick={onTools} />
        </div>
      )}
    </div>
  );
}

function Pill({ icon, label, on, onClick, children }: { icon?: IconName; label: string; on?: boolean; onClick: () => void; children?: React.ReactNode }) {
  return (
    <Tooltip content={label}>
      <button
        aria-label={label}
        aria-pressed={on}
        onClick={onClick}
        className={`focus-ring flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-label transition-colors duration-fast ${
          on ? "bg-np-accent text-np-on-accent" : "bg-white/10 text-fg hover:bg-white/20"
        }`}
      >
        {icon ? <Icon name={icon} size={18} /> : children}
      </button>
    </Tooltip>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-body text-np-fg-muted">{children}</div>;
}

/** Romaji (or, when that is the main line, the original) and translation under a line. */
export function Under({ sub, i, orig }: { sub: SubLines; i: number; orig?: string }) {
  const ro = orig ?? sub.romaji?.[i];
  const tr = sub.translation?.[i];
  if (!ro && !tr) return null;
  return (
    <>
      {ro && <span className="rp-romaji mt-0.5 block text-[0.55em] font-medium leading-snug tracking-normal opacity-80">{ro}</span>}
      {tr && <span className="rp-translation mt-0.5 block text-[0.58em] font-medium leading-snug tracking-normal opacity-70">{tr}</span>}
    </>
  );
}

function Synced({ trackId, lyrics, size, sub }: { trackId: string; lyrics: Lyrics; size: "md" | "lg"; sub: SubLines }) {
  const lines = useMemo(() => mainLines(parseLRC(lyrics.synced), sub.main), [lyrics.synced, sub.main]);
  const offsetSec = lyrics.offsetMs / 1000;
  const { position } = useViewTime();
  const box = useRef<HTMLDivElement>(null);
  const userScrollUntil = useRef(0);
  const active = activeIndex(lines, position + offsetSec);
  const fx = useFxName();
  const words = useActiveWords(trackId, lyrics, lines, active);

  useEffect(() => {
    if (Date.now() < userScrollUntil.current) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${Math.max(active, 0)}"]`);
    if (el && box.current) {
      const target = el.offsetTop - box.current.clientHeight * 0.38;
      box.current.scrollTo({ top: target, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  }, [active, sub.translation, sub.romaji, sub.main]);

  return (
    <div
      ref={box}
      className="rp-scroll mask-fade-y no-scrollbar relative h-full overflow-y-auto px-6"
      onWheel={() => (userScrollUntil.current = Date.now() + 3000)}
      onTouchMove={() => (userScrollUntil.current = Date.now() + 3000)}
    >
      <div className="h-[35%]" />
      {lines.map((l, i) => (
        <button
          key={i}
          data-line={i}
          data-state={i === active ? "now" : i < active ? "past" : "next"}
          onClick={() => {
            userScrollUntil.current = 0;
            ctl.seek(Math.max(0, l.t - offsetSec));
          }}
          className={`rp-line focus-ring block w-full rounded-control py-2 text-left transition-[color,opacity,transform] duration-slow ease-out
            ${size === "lg" ? "font-semibold" : "text-lyric-sm"}
            ${i === active ? "text-fg" : i < active ? "text-fg/35" : "text-fg/45 hover:text-fg/70"}`}
        >
          {i === active && l.text ? <SungLine words={words} text={l.text} fx={fx} offsetSec={offsetSec} /> : l.text || "♪"}
          <Under sub={sub} i={i} orig={l.orig} />
        </button>
      ))}
      <div className="h-[50%]" />
    </div>
  );
}

/** Lyrics tools: timing, search with your own words, paste. */
function LyricsTools({ tab, setTab, lyrics, onClose }: { tab: Tab; setTab: (t: Tab) => void; lyrics?: Lyrics; onClose: () => void }) {
  const track = useViewTrack(); // the song on the bar: this device or the one being remote-controlled
  if (!track) return null;
  const tabs: [Tab, string][] = [
    ["offset", t("player.lyrics.tabOffset")],
    ["search", t("player.lyrics.tabSearch")],
    ["paste", t("player.lyrics.tabPaste")],
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t("player.lyrics.toolsTitle")} description={`${track.title} · ${track.artist}`}>
      <div role="tablist" className="mb-4 flex gap-1 rounded-full bg-surface-2 p-1">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`focus-ring h-9 flex-1 rounded-full px-3 text-label ${tab === k ? "bg-surface-4 text-fg" : "text-fg-muted hover:text-fg"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "offset" && <OffsetTool trackId={track.id} lyrics={lyrics} />}
      {tab === "search" && (
        <LyricsSearch trackId={track.id} defaultTitle={track.title} defaultArtist={track.artist} durationSec={track.durationMs / 1000} auto onDone={onClose} />
      )}
      {tab === "paste" && <PasteTool trackId={track.id} initial={lyrics?.synced || lyrics?.plain || ""} onDone={onClose} />}
    </Dialog>
  );
}

function setLyrics(trackId: string, l: Lyrics) {
  queryClient.setQueryData(["lyrics", trackId], l);
}

function OffsetTool({ trackId, lyrics }: { trackId: string; lyrics?: Lyrics }) {
  const [offset, setOffset] = useState(lyrics?.offsetMs ?? 0);
  const timer = useRef<number | null>(null);
  const nudge = (d: number) => {
    const v = d === 0 ? 0 : offset + d;
    setOffset(v);
    queryClient.setQueryData(["lyrics", trackId], (l: Lyrics | undefined) => (l ? { ...l, offsetMs: v } : l));
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      api<Lyrics>(`/api/tracks/${trackId}/lyrics`, { method: "PUT", json: { offsetMs: v } })
        .then(() => queryClient.invalidateQueries({ queryKey: ["words", trackId] }))
        .catch(() => toast(t("player.lyrics.offsetFailed"), "error"));
    }, 500);
  };
  const reset = async () => {
    try {
      setLyrics(trackId, await api<Lyrics>(`/api/tracks/${trackId}/lyrics`, { method: "PUT", json: { reset: true } }));
      toast(t("player.lyrics.resetDone"), "success");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const choice = lyrics?.choice ?? "auto";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="mb-2 text-label">{t("player.lyrics.offset")}</div>
        <div className="flex items-center justify-center gap-2">
          <Button onClick={() => nudge(-500)} aria-label={t("player.lyrics.earlier")}>
            −0.5 s
          </Button>
          <span className="min-w-24 text-center text-title-3 tabular" aria-live="polite">
            {offset > 0 ? "+" : ""}
            {(offset / 1000).toFixed(1)} s
          </span>
          <Button onClick={() => nudge(500)} aria-label={t("player.lyrics.later")}>
            +0.5 s
          </Button>
        </div>
        <p className="mt-2 text-center text-caption text-fg-muted">{t("player.lyrics.offsetHint")}</p>
        {offset !== 0 && (
          <div className="mt-1 flex justify-center">
            <Button size="sm" variant="ghost" onClick={() => nudge(0)}>
              {t("player.lyrics.offsetZero")}
            </Button>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-control bg-surface-2 px-3 py-2 text-body-sm">
        <span>
          {t("player.lyrics.source")}: <strong>{t(`player.lyrics.choice.${choice}`)}</strong>
        </span>
        {choice === "mine" && (
          <Button size="sm" variant="ghost" onClick={reset}>
            {t("player.lyrics.useAuto")}
          </Button>
        )}
      </div>
    </div>
  );
}

type Candidate = { id: number; title: string; artist: string; album: string; durationSec: number; synced: boolean; preview: string; picks: number; durationOk: boolean };

/** Search LRCLIB with your own words when the title / artist are written differently. */
function LyricsSearch({
  trackId,
  defaultTitle,
  defaultArtist,
  durationSec,
  auto,
  onDone,
}: {
  trackId: string;
  defaultTitle: string;
  defaultArtist: string;
  durationSec: number;
  auto?: boolean;
  onDone: () => void;
}) {
  const clean = (s: string) => s.replace(/\s*[([][^)\]]*[)\]]/g, "").trim() || s;
  const [title, setTitle] = useState(clean(defaultTitle));
  const [artist, setArtist] = useState((defaultArtist.split(/,|&| ft\.? | feat\.? /i)[0] ?? "").trim());
  const [free, setFree] = useState("");
  const [query, setQuery] = useState<string | null>(auto ? `title=${encodeURIComponent(clean(defaultTitle))}&artist=${encodeURIComponent(artist)}` : null);
  const [busy, setBusy] = useState<number | null>(null);
  const res = useQuery({
    queryKey: ["lyricsCandidates", trackId, query],
    queryFn: () => api<{ results: Candidate[] }>(`/api/tracks/${trackId}/lyrics/candidates?${query}`),
    enabled: query !== null,
    staleTime: 5 * 60_000,
    retry: 0,
  });
  const run = (e?: React.FormEvent) => {
    e?.preventDefault();
    const p = new URLSearchParams();
    if (free.trim()) p.set("q", free.trim());
    else {
      p.set("title", title.trim());
      if (artist.trim()) p.set("artist", artist.trim());
    }
    setQuery(p.toString());
  };
  const pick = async (c: Candidate) => {
    setBusy(c.id);
    try {
      setLyrics(trackId, await api<Lyrics>(`/api/tracks/${trackId}/lyrics`, { method: "PUT", json: { lrclibId: c.id } }));
      toast(t("player.lyrics.picked"), "success");
      onDone();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={run} className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <input className="input h-10 text-body-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("player.lyrics.songTitle")} aria-label={t("player.lyrics.songTitle")} />
          <input className="input h-10 text-body-sm" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder={t("player.lyrics.artist")} aria-label={t("player.lyrics.artist")} />
        </div>
        <div className="flex gap-2">
          <input className="input h-10 min-w-0 flex-1 text-body-sm" value={free} onChange={(e) => setFree(e.target.value)} placeholder={t("player.lyrics.freeSearch")} aria-label={t("player.lyrics.freeSearch")} />
          <Button type="submit" icon="search" loading={res.isFetching}>
            {t("common.search")}
          </Button>
        </div>
      </form>
      {res.error && <p className="text-body-sm text-danger">{(res.error as Error).message}</p>}
      {res.data && !res.data.results.length && <p className="py-2 text-center text-body-sm text-fg-muted">{t("player.lyrics.noResults")}</p>}
      <ul className="flex max-h-[45dvh] flex-col gap-2 overflow-y-auto">
        {res.data?.results.map((c) => (
          <li key={c.id} className="rounded-control bg-surface-2 p-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-label">{c.title}</div>
                <div className="truncate text-caption text-fg-muted">
                  {c.artist}
                  {c.album ? ` · ${c.album}` : ""} · {fmtTime(c.durationSec)}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {c.synced && <Badge>{t("player.lyrics.synced")}</Badge>}
                  {c.durationOk ? <Badge>{t("player.lyrics.lengthMatches")}</Badge> : durationSec > 0 && <Badge warn>{t("player.lyrics.lengthDiffers")}</Badge>}
                  {c.picks > 0 && <Badge accent>{t("player.lyrics.picks", { n: c.picks })}</Badge>}
                </div>
              </div>
              <Button size="sm" variant="primary" loading={busy === c.id} onClick={() => pick(c)}>
                {t("player.lyrics.use")}
              </Button>
            </div>
            {c.preview && <p className="mt-2 line-clamp-3 whitespace-pre-line text-caption text-fg-muted">{c.preview}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Badge({ children, accent, warn }: { children: React.ReactNode; accent?: boolean; warn?: boolean }) {
  return <span className={`rounded-xs px-1.5 text-caption ${accent ? "bg-accent-soft text-accent" : warn ? "bg-surface-3 text-warning" : "bg-surface-3 text-fg-muted"}`}>{children}</span>;
}

function PasteTool({ trackId, initial, onDone }: { trackId: string; initial: string; onDone: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      setLyrics(trackId, await api<Lyrics>(`/api/tracks/${trackId}/lyrics`, { method: "PUT", json: { text } }));
      onDone();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm text-fg-muted">{t("player.lyrics.pasteHint")}</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10} className="input min-h-52 w-full font-mono text-body-sm" placeholder="[00:12.30] …" />
      <div className="flex justify-end">
        <Button variant="primary" onClick={save} loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}
