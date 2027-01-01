/** The fonts that the formulas in `text` are written in, as the style sheet of KaTeX says it: `normal 400 1em KaTeX_AMS`. */
export function fontsOf(text: ParentNode): string[] {
  const fonts = new Set<string>();
  for (const sheet of document.styleSheets) {
    let rules: Iterable<CSSRule> = [];
    try {
      rules = sheet.cssRules;
    } catch {
      // A sheet of a browser extension cannot be read.
    }
    for (const rule of rules as Iterable<Partial<CSSStyleRule>>) {
      if (!rule.style || !rule.selectorText?.startsWith('.katex')) continue;
      const { fontFamily, fontStyle, fontWeight } = rule.style;
      if (fontFamily.includes('KaTeX_') && text.querySelector(rule.selectorText)) fonts.add(`${fontStyle || 'normal'} ${fontWeight || '400'} 1em ${fontFamily}`);
    }
  }
  return [...fonts];
}

/**
 * Loads the fonts of the formulas that are still far below. The browser loads a font when it lays out its first letter, and for printing it does
 * not wait for that: the symbols would be missing on paper. Only when the browser is idle and has the fonts of what is on the screen.
 */
export function loadFontsLater(text: HTMLElement): () => void {
  let live = true;
  const load = async () => {
    await document.fonts.ready;
    if (live) await Promise.allSettled(fontsOf(text).map((font) => document.fonts.load(font)));
  };
  // Safari has no requestIdleCallback.
  const later = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1000));
  later(() => void (live && document.fonts && load()));
  return () => {
    live = false;
  };
}
