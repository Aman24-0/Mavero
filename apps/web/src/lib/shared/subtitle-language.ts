/**
 * FIX 3 — clean subtitle LANGUAGE names.
 *
 * The player's subtitle tracks historically carry RAW labels produced by the
 * upstream APIs — e.g. "English - Citadel" or "Albanian —
 * The_Odyssey_2026_1080p_AMZN_WEB-DL_DD5.1...KyoGo". The Settings "Language"
 * row must show ONLY the clean language name ("English", "Albanian"),
 * stripped of release/file names, and the subtitle sheet groups its rows by
 * the same clean name. One pure helper, used by both surfaces, so the row
 * value and the sheet's group labels can never disagree.
 *
 * Derivation order (first match wins):
 *   1. the track's `language` field — a known 2/3-letter code is mapped to
 *      its English name ("en" → "English"); an already-clean word
 *      ("Albanian") is used as-is;
 *   2. the track's `label` — split on the common separators the APIs use
 *      (" - ", " — ", " – ", " | ", ": "), take the FIRST chunk (the part
 *      before the file/release name), strip file-name-ish residue
 *      (extension dots, SRT/VTT markers, release tags), then map/capitalize;
 *   3. fallback "Subtitles" — never invent a language that is not there.
 */

/** Common BCP-47 / ISO-639 codes the adapters emit, mapped to display names. */
const LANGUAGE_CODES: Readonly<Record<string, string>> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
  pt: 'Portuguese', ru: 'Russian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
  ar: 'Arabic', hi: 'Hindi', bn: 'Bengali', ta: 'Tamil', te: 'Telugu',
  ml: 'Malayalam', kn: 'Kannada', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi',
  tr: 'Turkish', id: 'Indonesian', ms: 'Malay', th: 'Thai', vi: 'Vietnamese',
  fil: 'Filipino', tl: 'Tagalog', pl: 'Polish', nl: 'Dutch', sv: 'Swedish',
  no: 'Norwegian', da: 'Danish', fi: 'Finnish', cs: 'Czech', sk: 'Slovak',
  hu: 'Hungarian', ro: 'Romanian', bg: 'Bulgarian', uk: 'Ukrainian', he: 'Hebrew',
  fa: 'Persian', ur: 'Urdu', sw: 'Swahili', el: 'Greek',
};

/** The separators upstream labels join the language and the file name with. */
const LABEL_SEPARATORS = / [-–—|] | — | – | - | \| |: /;

/** Residue that marks a chunk as a FILE/RELEASE name, not a language. */
const FILE_NAME_NOISE = /\.(srt|vtt|ass|ssa|sub|zip)\b|web[-_ ]?dl|bluray|brrip|hdtv|x264|x265|hevc|aac\d?|ddp?\d|eac3|aac|5\.?1|7\.?1|1080p|720p|2160p|4k|hdr10?| Proper |remux|amzn|nf|netflix|hmax|atvp|kyogo/i;

/** Capitalize a plain language word ("english" → "English"). */
function capitalizeWord(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Resolve a raw chunk to a clean language name, or '' when it is noise. */
function toLanguageName(raw: string): string {
  const value = raw.trim().replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
  if (!value) return '';
  // A pure language code ("en", "fil") → the mapped display name.
  const code = LANGUAGE_CODES[value.toLowerCase()];
  if (code) return code;
  // Language words may be lowercase/caps ("ENGLISH", "english").
  if (/^[a-z]+$/i.test(value) && value.length <= 20 && !FILE_NAME_NOISE.test(value)) {
    return capitalizeWord(value.toLowerCase());
  }
  return '';
}

/**
 * The clean LANGUAGE name for one subtitle track. Pure, SSR-safe,
 * never throws.
 */
export function cleanSubtitleLanguageName(track: { language?: string; label?: string }): string {
  // 1. The `language` field — usually the cleanest signal.
  const language = (track.language ?? '').trim();
  if (language) {
    const mapped = toLanguageName(language);
    if (mapped) return mapped;
  }
  // 2. The `label` — take the first separator chunk (the language part).
  const label = (track.label ?? '').trim();
  if (label) {
    const first = label.split(LABEL_SEPARATORS)[0]?.trim() ?? '';
    const fromFirst = toLanguageName(first);
    if (fromFirst) return fromFirst;
    // The first chunk may be ALL file name ("English" rode on the language
    // field only) — sweep the chunks for the first language-looking one.
    for (const chunk of label.split(LABEL_SEPARATORS)) {
      const mapped = toLanguageName(chunk ?? '');
      if (mapped) return mapped;
    }
    // No recognizable language anywhere — the label is a file name.
    return '';
  }
  return '';
}

/** The fallback shown when no clean name can be derived. */
export const SUBTITLE_LANGUAGE_FALLBACK = 'Subtitles';
