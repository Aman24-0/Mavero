// ONE shared M3U chunker for BOTH playlist-ingestion flows.
//
// WHY IT EXISTS (2026-12-23): the admin "Fetch & Save" flow used to download
// the playlist in the BROWSER and split it client-side. Playlist hosts that
// block non-browser clients (premiumplugx.live answers HTTP 403 to anything
// without a desktop-browser identity, and always blocks cross-origin browser
// fetches — a browser fetch cannot omit Origin, and the host 403s foreign
// Origins) made that impossible. The initial download now happens SERVER-SIDE
// (bounded, SSRF-guarded fetchLivetvSourceText with a browser-shaped header
// set) and the server returns the SAME ~20-channel chunks the browser used to
// build — so the client-driven chunk upload, its progress UI and the
// per-chunk failure accounting are unchanged.
//
// The upload-file flow keeps splitting client-side from the local File text
// (nothing to download) — both flows therefore share this one implementation.
//
// Chunk shape: the M3U header lines (#-prefixed lines BEFORE the first
// #EXTINF) + up to `perChunk` channel entries. 20 entries per chunk keeps each
// ingest-chunk request comfortably inside the DB/Netlify time budget
// (2026-10 round 12).

/** Splits an M3U document into header + N-entry chunks. Empty input → []. */
export function splitM3uIntoChunks(text: string, perChunk = 20): string[] {
  const lines = text.split(/\r?\n/);
  const firstExtinf = lines.findIndex((line) => line.startsWith('#EXTINF'));
  const headerLines = (firstExtinf > 0 ? lines.slice(0, firstExtinf) : lines).filter((line) => line.startsWith('#'));
  const header = headerLines.length > 0 ? headerLines.join('\n') : '#EXTM3U';
  const body = firstExtinf >= 0 ? lines.slice(firstExtinf) : [];
  const entries: string[] = [];
  let current: string[] = [];
  for (const line of body) {
    if (line.startsWith('#EXTINF')) {
      if (current.length) entries.push(current.join('\n'));
      current = [line];
    } else if (current.length) {
      current.push(line);
    }
  }
  if (current.length) entries.push(current.join('\n'));
  if (entries.length === 0) return [];
  const chunks: string[] = [];
  for (let i = 0; i < entries.length; i += perChunk) {
    chunks.push(`${header}\n${entries.slice(i, i + perChunk).join('\n')}`);
  }
  return chunks;
}
