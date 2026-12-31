// Player themes are stylesheets: the built-in ones and those users write. All
// go through here: parsed by the browser, limited to the player with @scope,
// and stripped of anything that loads from an address (a pasted theme must not
// be able to report what someone listens to).

export type Checked = { css: string; removed: number; error: boolean };

/**
 * ".rp" means the player itself. Inside @scope browsers differ on whether that
 * matches the scope's own root; ":scope" always does. Tripled, so a theme wins
 * over the app's colours for the player. ".rp-mobile" is that same element.
 */
function rootSelectors(rules: CSSRuleList) {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSStyleRule) r.selectorText = r.selectorText.replace(/\.rp(?![\w-])/g, ":scope:scope:scope").replace(/\.rp-mobile(?![\w-])/g, ":scope.rp-mobile");
    else if (r instanceof CSSGroupingRule) rootSelectors(r.cssRules);
  }
}

const canScope = typeof CSSScopeRule !== "undefined";

/** Addresses other than data: ones, or escapes that could hide them. */
function loadsSomething(text: string): boolean {
  if (/(?:url|src)\(\s*(?!["']?data:)["']?[^)\s"']/i.test(text)) return true;
  if (/image-set\(\s*["'](?!data:)/i.test(text)) return true;
  return /--[\w-]+\s*:[^;}]*\\/.test(text);
}

export function checkTheme(source: string): Checked {
  let sheet: CSSStyleSheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(source); // drops @import by itself
  } catch {
    return { css: "", removed: 0, error: true };
  }
  const inside: string[] = [];
  const outside: string[] = [];
  let removed = (source.match(/@import\b/gi) ?? []).length;
  const visit = (rules: CSSRuleList): string[] => {
    const out: string[] = [];
    for (const r of Array.from(rules)) {
      const text = r.cssText;
      if (loadsSomething(text)) {
        // A group: keep its harmless rules.
        if (r instanceof CSSMediaRule || r instanceof CSSSupportsRule) {
          const kept = visit(r.cssRules);
          const cond = r instanceof CSSMediaRule ? `@media ${r.media.mediaText}` : `@supports ${r.conditionText}`;
          if (kept.length) out.push(`${cond} {\n${kept.join("\n")}\n}`);
        } else removed++;
        continue;
      }
      // Names that are global in CSS can't live inside @scope.
      if (r instanceof CSSKeyframesRule || r instanceof CSSFontFaceRule || r.constructor.name === "CSSPropertyRule") outside.push(text);
      else out.push(text);
    }
    return out;
  };
  rootSelectors(sheet.cssRules);
  inside.push(...visit(sheet.cssRules));
  const css = canScope && inside.length ? `${outside.join("\n")}\n@scope (.rp) {\n${inside.join("\n")}\n}` : "";
  return { css, removed, error: source.trim() !== "" && !inside.length && !outside.length && !removed && !/^\s*(\/\*[\s\S]*?\*\/\s*)*$/.test(source) };
}

let current: CSSStyleSheet | null = null;

/** Make `source` the player's theme ("" = none). */
export function applyThemeCSS(source: string): void {
  if (current) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== current);
  current = null;
  const { css } = checkTheme(source);
  if (!css) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  current = sheet;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}
