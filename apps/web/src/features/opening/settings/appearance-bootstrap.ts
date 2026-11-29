export const THEME_COLORS = {
  light: "#faf9f5",
  dark: "#1f1e1c",
} as const;

export const THEME_COLOR_META_ATTR = "data-aistudy-theme-color";

export function syncThemeColorMeta(theme: "light" | "dark"): () => void {
  const head = typeof document !== "undefined" ? document.head : null;
  if (!head || typeof document.createElement !== "function") return () => {};
  const color = theme === "dark" ? THEME_COLORS.dark : THEME_COLORS.light;
  const selector = `meta[name="theme-color"][${THEME_COLOR_META_ATTR}]`;
  let meta = typeof head.querySelector === "function" ? head.querySelector<HTMLMetaElement>(selector) : null;
  const created = !meta;
  const previousContent = meta?.getAttribute("content") ?? null;
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.setAttribute(THEME_COLOR_META_ATTR, "true");
  }
  meta.content = color;
  if (head.firstChild !== meta && typeof head.insertBefore === "function") {
    head.insertBefore(meta, head.firstChild ?? null);
  }
  return () => {
    if (!meta) return;
    if (created) meta.remove();
    else if (previousContent === null) meta.removeAttribute("content");
    else meta.content = previousContent;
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
