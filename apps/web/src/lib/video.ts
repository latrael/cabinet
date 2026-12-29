const YT = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{6,})/;
const VIMEO = /vimeo\.com\/(\d+)/;

export function videoIds(url: string | undefined) {
  return { yt: url ? YT.exec(url)?.[1] : undefined, vm: url ? VIMEO.exec(url)?.[1] : undefined };
}

/** The player address for a YouTube or Vimeo link, or null for any other address. */
export function playerUrl(url: string | undefined): string | null {
  const { yt, vm } = videoIds(url);
  if (yt) {
    const t = /[?&#](?:t|start)=(\d+)/.exec(url!)?.[1];
    return `https://www.youtube-nocookie.com/embed/${yt}?rel=0${t ? `&start=${t}` : ''}`;
  }
  return vm ? `https://player.vimeo.com/video/${vm}` : null;
}
