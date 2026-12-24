// Admin: API apps (service to service) and the Spotify → YouTube conversion log.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AdminUser } from "@/lib/api";
import { queryClient } from "@/lib/queries";
import { fmtAgo, fmtMs } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Hint, Tip } from "@/components/ui/Tips";
import { toast } from "@/components/ui/Toast";
import { t } from "@/i18n";

type App = { id: string; name: string; clientId: string; scopes: string[]; userId: string; userName: string; disabled: boolean; createdAt: number; lastUsedAt: number };
type Scope = { id: string; description: string };
type AppsResp = { apps: App[]; scopes: Scope[] };
type SpotifyMatch = {
  spotifyId: string;
  title: string;
  artists: string;
  durationMs: number;
  videoId: string;
  videoTitle: string;
  score: number;
  status: "matched" | "failed";
  error: string;
  uses: number;
  createdAt: number;
  updatedAt: number;
};

function Card({ title, icon, tip, children }: { title: string; icon: IconName; tip?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-card bg-surface-1 p-4 md:col-span-2">
      <h3 className="flex items-center gap-2 text-title-3">
        <Icon name={icon} size={20} className="text-accent" />
        <span className="flex-1">{title}</span>
        {tip && <Tip>{tip}</Tip>}
      </h3>
      {children}
    </section>
  );
}

const copy = (s: string) =>
  navigator.clipboard.writeText(s).then(
    () => toast(t("apps.copied"), "success"),
    () => toast(t("apps.copyFailed"), "error"),
  );

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  return (
    <label className="flex flex-col gap-1 text-body-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="flex items-center gap-2 rounded-control bg-surface-2 p-2">
        <code className={`min-w-0 flex-1 break-all font-mono text-caption ${secret ? "text-accent" : ""}`}>{value}</code>
        <Button size="sm" icon="clipboard" onClick={() => void copy(value)} aria-label={t("common.copy")} />
      </span>
    </label>
  );
}

/** API apps: client ID + secret → short-lived tokens limited to scopes. */
export function AppsCard() {
  const q = useQuery({ queryKey: ["admin", "apps"], queryFn: () => api<AppsResp>("/api/admin/apps") });
  const users = useQuery({ queryKey: ["admin", "users"], queryFn: () => api<{ users: AdminUser[] }>("/api/admin/users") });
  const [edit, setEdit] = useState<App | "new" | null>(null);
  const [secret, setSecret] = useState<{ app: App; secret: string } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "apps"] });

  const rotate = async (a: App) => {
    if (!confirm(t("apps.rotateConfirm", { name: a.name }))) return;
    try {
      const r = await api<{ clientSecret: string }>(`/api/admin/apps/${a.id}/secret`, { method: "POST" });
      setSecret({ app: a, secret: r.clientSecret });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const remove = async (a: App) => {
    if (!confirm(t("apps.deleteConfirm", { name: a.name }))) return;
    try {
      await api(`/api/admin/apps/${a.id}`, { method: "DELETE" });
      refresh();
      toast(t("apps.deleted"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const apps = q.data?.apps ?? [];
  return (
    <Card title={t("apps.title")} icon="key" tip={t("apps.tip")}>
      {apps.length === 0 && <p className="text-body-sm text-fg-muted">{t("apps.empty")}</p>}
      {apps.map((a) => (
        <div key={a.id} className={`flex flex-col gap-2 rounded-control bg-surface-2 p-3 md:flex-row md:items-center ${a.disabled ? "opacity-60" : ""}`}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-label">{a.name}</span>
              {a.disabled && <span className="rounded-full bg-surface-4 px-2 text-caption text-fg-muted">{t("apps.disabled")}</span>}
            </div>
            <div className="flex items-center gap-1 text-caption text-fg-muted">
              <code className="truncate font-mono">{a.clientId}</code>
              <button className="focus-ring rounded p-0.5 hover:text-fg" onClick={() => void copy(a.clientId)} aria-label={t("common.copy")}>
                <Icon name="clipboard" size={14} />
              </button>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {a.scopes.map((s) => (
                <span key={s} className="rounded-full bg-surface-4 px-2 py-0.5 font-mono text-caption">
                  {s}
                </span>
              ))}
            </div>
            <div className="mt-1 text-caption text-fg-muted">
              {t("apps.actsAs", { name: a.userName || a.userId })} · {a.lastUsedAt ? t("apps.used", { ago: fmtAgo(a.lastUsedAt) }) : t("apps.neverUsed")}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => setEdit(a)}>
              {t("apps.edit")}
            </Button>
            <Button size="sm" icon="key" onClick={() => void rotate(a)}>
              {t("apps.rotate")}
            </Button>
            <Button size="sm" variant="danger" icon="trash" onClick={() => void remove(a)} aria-label={t("apps.delete")} />
          </div>
        </div>
      ))}
      <div>
        <Button variant="primary" icon="plus" onClick={() => setEdit("new")}>
          {t("apps.create")}
        </Button>
      </div>
      {edit && (
        <AppDialog
          app={edit === "new" ? null : edit}
          scopes={q.data?.scopes ?? []}
          users={users.data?.users ?? []}
          onClose={() => setEdit(null)}
          onCreated={(app, s) => setSecret({ app, secret: s })}
          onSaved={refresh}
        />
      )}
      {secret && <SecretDialog app={secret.app} secret={secret.secret} onClose={() => (setSecret(null), refresh())} />}
    </Card>
  );
}

function AppDialog({
  app,
  scopes,
  users,
  onClose,
  onCreated,
  onSaved,
}: {
  app: App | null;
  scopes: Scope[];
  users: AdminUser[];
  onClose: () => void;
  onCreated: (a: App, secret: string) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(app?.name ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set(app?.scopes ?? []));
  const [userId, setUserId] = useState(app?.userId ?? "");
  const [disabled, setDisabled] = useState(app?.disabled ?? false);
  const [busy, setBusy] = useState(false);
  const toggle = (s: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), scopes: [...picked], ...(userId ? { userId } : {}) };
      if (app) {
        await api(`/api/admin/apps/${app.id}`, { method: "PATCH", json: { ...body, disabled } });
        toast(t("apps.saved"), "success");
      } else {
        const r = await api<{ app: App; clientSecret: string }>("/api/admin/apps", { method: "POST", json: body });
        onCreated(r.app, r.clientSecret);
      }
      onSaved();
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={app ? t("apps.editTitle") : t("apps.createTitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || picked.size === 0} onClick={() => void save()}>
            {app ? t("common.save") : t("apps.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-body-sm">
          <span>{t("apps.name")}</span>
          <input className="input h-11" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("apps.namePlaceholder")} />
        </label>
        <div className="flex flex-col gap-1.5 text-body-sm">
          <span>{t("apps.scopes")}</span>
          {scopes.map((s) => (
            <label key={s.id} className="flex cursor-pointer items-start gap-3 rounded-control p-2 hover:bg-surface-2">
              <input type="checkbox" className="mt-1" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
              <span className="min-w-0">
                <code className="font-mono text-label">{s.id}</code>
                <span className="block text-caption text-fg-muted">{s.description}</span>
              </span>
            </label>
          ))}
        </div>
        <label className="flex flex-col gap-1.5 text-body-sm">
          <span>{t("apps.user")}</span>
          <select className="input h-11" value={userId} onChange={(e) => setUserId(e.target.value)}>
            {!app && <option value="">{t("apps.userMe")}</option>}
            {users
              .filter((u) => !u.disabled)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name || u.email} ({u.email})
                </option>
              ))}
          </select>
          <span className="text-caption text-fg-muted">{t("apps.userHint")}</span>
        </label>
        {app && (
          <label className="flex items-center gap-2 text-body-sm">
            <input type="checkbox" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
            {t("apps.disableToggle")}
          </label>
        )}
      </div>
    </Dialog>
  );
}

function SecretDialog({ app, secret, onClose }: { app: App; secret: string; onClose: () => void }) {
  const curl = `curl -X POST ${location.origin}/api/oauth/token \\\n  -d grant_type=client_credentials \\\n  -d client_id=${app.clientId} \\\n  -d client_secret=${secret} \\\n  -d "scope=${app.scopes.join(" ")}"`;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("apps.secretTitle", { name: app.name })}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("apps.secretDone")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 rounded-control bg-accent-soft p-3 text-body-sm">
          <Icon name="alert" size={16} className="shrink-0 text-accent" />
          {t("apps.secretOnce")}
        </div>
        <CopyField label="client_id" value={app.clientId} />
        <CopyField label="client_secret" value={secret} secret />
        <div className="flex flex-col gap-1 text-body-sm">
          <span className="text-fg-muted">{t("apps.curl")}</span>
          <pre className="overflow-x-auto rounded-control bg-surface-2 p-2 font-mono text-caption">{curl}</pre>
          <div>
            <Button size="sm" icon="clipboard" onClick={() => void copy(curl)}>
              {t("common.copy")}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** What Spotify songs became on YouTube: review, and forget bad matches. */
export function SpotifyLogCard() {
  const q = useQuery({ queryKey: ["admin", "spotify"], queryFn: () => api<{ items: SpotifyMatch[] }>("/api/admin/spotify?limit=200"), refetchInterval: 30_000 });
  const [filter, setFilter] = useState<"all" | "matched" | "failed">("all");
  const forget = async (m: SpotifyMatch) => {
    try {
      await api(`/api/admin/spotify/${m.spotifyId}`, { method: "DELETE" });
      queryClient.invalidateQueries({ queryKey: ["admin", "spotify"] });
      toast(t("apps.spotify.forgotten", { title: m.title }));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const items = (q.data?.items ?? []).filter((m) => filter === "all" || m.status === filter);
  const count = (s: "matched" | "failed") => (q.data?.items ?? []).filter((m) => m.status === s).length;
  return (
    <Card title={t("apps.spotify.title")} icon="music-note">
      <Hint id="admin-spotify">{t("apps.spotify.hint")}</Hint>
      <div className="flex gap-2">
        {(["all", "matched", "failed"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`focus-ring h-8 rounded-full px-3 text-label ${filter === f ? "bg-accent text-fg-on-accent" : "bg-surface-2 text-fg-muted"}`}
          >
            {t(`apps.spotify.${f}`)}
            {f !== "all" && ` (${count(f)})`}
          </button>
        ))}
      </div>
      {items.length === 0 && <p className="text-body-sm text-fg-muted">{t("apps.spotify.empty")}</p>}
      <div className="flex flex-col divide-y divide-line">
        {items.map((m) => (
          <div key={m.spotifyId} className="flex flex-col gap-1 py-2 text-body-sm md:flex-row md:items-center md:gap-3">
            <div className="min-w-0 flex-1">
              <a href={`https://open.spotify.com/track/${m.spotifyId}`} target="_blank" rel="noreferrer" className="block truncate hover:underline">
                {m.title} <span className="text-fg-muted">· {m.artists}</span>
              </a>
              <div className="truncate text-caption text-fg-muted">
                {m.durationMs > 0 && fmtMs(m.durationMs)} ·{" "}
                {m.status === "matched" ? (
                  <a href={`https://music.youtube.com/watch?v=${m.videoId}`} target="_blank" rel="noreferrer" className="hover:underline">
                    → {m.videoTitle}
                  </a>
                ) : (
                  <span className="text-danger" title={m.error}>
                    {m.error || t("apps.spotify.failed")}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3 text-caption text-fg-muted">
              <span className={`rounded-full px-2 py-0.5 ${m.status === "matched" ? "bg-accent-soft text-accent" : "bg-surface-4 text-danger"}`}>
                {m.status === "matched" ? t("apps.spotify.score", { n: Math.round(m.score * 100) }) : t("apps.spotify.failed")}
              </span>
              <span>{t("apps.spotify.uses", { n: m.uses })}</span>
              <span>{fmtAgo(m.updatedAt)}</span>
              <Button size="sm" icon="retry" onClick={() => void forget(m)}>
                {t("apps.spotify.rematch")}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
