import type { ReactNode } from "react";
import "./disc-case.css";

/** Artwork as a CD case: on hover (of the nearest .group) it turns in 3D and the disc slides out. CSS only. */
export function DiscCase({ children }: { children: ReactNode }) {
  return (
    <div className="disc-case">
      <span className="disc-case-cd" aria-hidden />
      <div className="disc-case-box">
        <span className="disc-case-spine" aria-hidden />
        {children}
        <span className="disc-case-shine" aria-hidden />
      </div>
    </div>
  );
}
