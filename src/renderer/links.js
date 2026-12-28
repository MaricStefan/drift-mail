const bare = (host) => host.toLowerCase().replace(/^www\./, '');

/** If a link's visible text names one site but opens another, returns both names. */
export function mismatch(text, href) {
  const shown = text.trim().match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?$/i)?.[1];
  if (!shown) return null;
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const [a, b] = [bare(shown), bare(url.hostname)];
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`) ? null : { shown: a, real: b };
}
