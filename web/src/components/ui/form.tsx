import { useId, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Tip } from "./Tips";

// Building blocks of settings: a card (Group) of labelled rows.

export function Group({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <section className="rounded-card bg-surface-1 px-4 py-2">
      <h2 className="flex h-12 items-center gap-2 text-title-3">
        <Icon name={icon} size={20} className="text-accent" />
        {title}
      </h2>
      <div className="flex flex-col divide-y divide-line">{children}</div>
    </section>
  );
}

export function Row({ label, hint, tip, children }: { label: string; hint?: string; tip?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 md:flex-row md:items-center">
      <div className="min-w-0 flex-1">
        <div className="text-body">
          {label}
          {tip && <Tip label={label} className="ml-1">{tip}</Tip>}
        </div>
        {hint && <div className="text-body-sm text-fg-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ label, badge, hint, tip, on, set }: { label: string; badge?: string; hint?: string; tip?: string; on: boolean; set: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-4 py-4">
      <div className="min-w-0 flex-1">
        <div className="text-body">
          <span id={id}>{label}</span>
          {badge && <span className="ml-2 rounded-xs bg-accent-soft px-1.5 py-0.5 text-overline text-accent">{badge}</span>}
          {tip && <Tip label={label} className="ml-1">{tip}</Tip>}
        </div>
        {hint && <div className="text-body-sm text-fg-muted">{hint}</div>}
      </div>
      <button
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        onClick={() => set(!on)}
        className={`focus-ring relative h-7 w-12 shrink-0 rounded-full transition-colors duration-fast ${on ? "bg-accent" : "bg-surface-4"}`}
      >
        <span className={`absolute top-1 size-5 rounded-full bg-fg transition-[left] duration-fast ${on ? "left-6 !bg-fg-on-accent" : "left-1"}`} />
      </button>
    </div>
  );
}

export function Segmented({ value, options, onChange, label }: { value: string; options: [string, string][]; onChange: (v: string) => void; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-control bg-surface-2 p-1">
      {options.map(([k, text]) => (
        <button
          key={k}
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`focus-ring h-9 rounded-[6px] px-3 text-label transition-colors duration-fast ${value === k ? "bg-surface-4 text-fg" : "text-fg-muted hover:text-fg"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Select({ value, options, onChange, label, className = "" }: { value: string; options: [string, string][]; onChange: (v: string) => void; label: string; className?: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`input h-10 text-body-sm ${className}`}>
      {options.map(([k, text]) => (
        <option key={k} value={k} className="bg-surface-3 text-fg">
          {text}
        </option>
      ))}
    </select>
  );
}
