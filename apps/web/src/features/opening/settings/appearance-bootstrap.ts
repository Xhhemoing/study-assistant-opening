export const THEME_COLORS = {
  light: "#faf9f5",
  dark: "#1f1e1c",
} as const;

export const THEME_COLOR_META_ATTR = "data-aistudy-theme-color";

export function syncThemeColorMeta(theme: "light" | "dark"): () => void {
  const head = typeof document !== "undefined" ? document.head : null;
  if (!head || typeof document.createElement !== "function") return () => {};
  const color = theme === "dark" ? THEME_COLORS.dark : THEME_COLORS.light;
  const selector = `meta[name="theme-color"][${THEME_COLOR_META_ATTR}]:not([media])`;

  const initialMeta = typeof head.querySelector === "function" ? head.querySelector<HTMLMetaElement>(selector) : null;
  const initialContent = initialMeta?.getAttribute("content") ?? null;
  let activeMeta: HTMLMetaElement | null = initialMeta;
  let createdBySync = false;

  const ensure = () => {
    const first = head.firstChild as Element | null;
    if (
      first &&
      first.nodeType === 1 &&
      first.tagName === "META" &&
      first.getAttribute("name") === "theme-color" &&
      first.getAttribute(THEME_COLOR_META_ATTR) === "true" &&
      !first.hasAttribute("media") &&
      first.getAttribute("content") === color
    ) {
      activeMeta = first as HTMLMetaElement;
      return;
    }

    let meta = typeof head.querySelector === "function" ? head.querySelector<HTMLMetaElement>(selector) : null;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.setAttribute(THEME_COLOR_META_ATTR, "true");
      createdBySync = true;
    }
    if (meta.getAttribute("content") !== color) {
      meta.content = color;
    }
    if (head.firstChild !== meta && typeof head.insertBefore === "function") {
      head.insertBefore(meta, head.firstChild ?? null);
    }
    activeMeta = meta;
  };

  ensure();

  // Next.js App Router can claim a bootstrap meta during hydration and remount viewport
  // metadata on client navigation; keep the resolved app theme-color first in <head>.
  const Observer = typeof MutationObserver === "function" ? MutationObserver : null;
  const observer = Observer ? new Observer(() => ensure()) : null;
  observer?.observe(head, { childList: true, subtree: true, attributes: true, attributeFilter: ["media", "content"] });

  return () => {
    observer?.disconnect();
    if (!activeMeta) return;
    if (createdBySync && activeMeta !== initialMeta) {
      activeMeta.remove();
    } else if (initialMeta && activeMeta === initialMeta) {
      if (initialContent === null) initialMeta.removeAttribute("content");
      else initialMeta.content = initialContent;
    }
  };
}

/** Static, parser-blocking head script. No request data is interpolated into executable code. */
export const appearanceBootstrap = `(function(){
  var p={},root=document.documentElement;
  try{var v=JSON.parse(localStorage.getItem('aistudy.appearance.v1')||'null');if(v&&v.version===1&&v.preferences&&typeof v.preferences==='object')p=v.preferences;}catch(_){}
  var dark=typeof matchMedia==='function'&&matchMedia('(prefers-color-scheme: dark)').matches;
  var theme=p.theme==='dark'||(p.theme!=='light'&&dark)?'dark':'light';
  root.setAttribute('data-theme',theme);
  root.setAttribute('data-reading-font',p.readingFont==='sans'?'sans':'serif');
  var reduce=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.setAttribute('data-motion',p.motion==='reduce'||reduce?'reduce':'full');
  var head=document.head;
  if(head&&typeof document.createElement==='function'){
    var color=theme==='dark'?'${THEME_COLORS.dark}':'${THEME_COLORS.light}';
    var meta=head.querySelector&&head.querySelector('meta[name="theme-color"][${THEME_COLOR_META_ATTR}]');
    if(!meta){meta=document.createElement('meta');meta.name='theme-color';meta.setAttribute('${THEME_COLOR_META_ATTR}','true');}
    meta.content=color;
    if(head.firstChild!==meta)head.insertBefore(meta,head.firstChild||null);
  }
})();`;
