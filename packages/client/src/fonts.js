/**
 * The theme's fonts, for the chapter's frames, which load nothing themselves. They are fetched from the client's own
 * release once for each visit, so the operator does not see a request each time a chapter is opened.
 */
let rules;

/** @returns {Promise<string>} the theme's `@font-face` rules with the fonts inside them, or '' when it has none */
export function themeFonts() {
  rules ??= load().catch(() => ''); // the chapter is still readable in the reader's own fonts
  return rules;
}

async function load() {
  const faces = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r instanceof CSSFontFaceRule);
  return (await Promise.all(faces.map(async (r) => {
    const src = r.style.getPropertyValue('src').match(/url\("?([^")]+)"?\)/)?.[1];
    const url = src && new URL(src, location.origin);
    if (!url || url.origin !== location.origin) return '';
    const res = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!res.ok) return '';
    let bin = '';
    for (const b of new Uint8Array(await res.arrayBuffer())) bin += String.fromCharCode(b);
    const of = (name) => { const v = r.style.getPropertyValue(name); return v ? `${name}:${v};` : ''; };
    return `@font-face{${of('font-family')}${of('font-style')}${of('font-weight')}${of('unicode-range')}src:url(data:font/woff2;base64,${btoa(bin)}) format("woff2");}`;
  }))).join('');
}
