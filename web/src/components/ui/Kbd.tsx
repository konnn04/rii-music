import { Fragment, type ReactNode } from "react";

/** A key cap. */
export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex h-[1.6em] min-w-[1.6em] items-center justify-center rounded-[5px] border border-b-2 border-line bg-surface-3 px-[0.4em] font-sans text-[11px] font-medium leading-none text-fg-muted ${className}`}
    >
      {children}
    </kbd>
  );
}

/** A shortcut like "Shift+←": one cap per key; "/" between spaces separates alternatives. */
export function Keys({ keys, className }: { keys: string; className?: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {keys.split(" / ").map((combo, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-caption text-fg-subtle">/</span>}
          {combo.split("+").map((k) => (
            <Kbd key={k} className={className}>
              {k.trim()}
            </Kbd>
          ))}
        </Fragment>
      ))}
    </span>
  );
}
