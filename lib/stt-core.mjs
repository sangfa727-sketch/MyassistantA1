// Pure logic for the Burmese offline speech-to-text (STT) slice.
// No browser APIs here so every rule is unit-testable in Node.
//
// Speech recognition itself is provided by tinyasr (Apache-2.0,
// https://github.com/dkaraush/tinyasr); this module only handles the
// state machine, transcript assembly and number detection around it.

export const STT_STATES = Object.freeze([
  "idle",
  "downloading",
  "loading",
  "listening",
  "processing",
  "error",
]);

// Allowed transitions. Anything else is ignored (returns current state)
// so a late worker message can never resurrect a finished session.
const TRANSITIONS = Object.freeze({
  idle: ["downloading", "loading", "listening", "error"],
  downloading: ["loading", "idle", "error"],
  loading: ["listening", "idle", "error"],
  listening: ["processing", "idle", "error"],
  processing: ["idle", "error"],
  error: ["downloading", "loading", "listening", "idle"],
});

export function nextSttState(current, next) {
  if (!STT_STATES.includes(current) || !STT_STATES.includes(next)) return current;
  if (current === next) return current;
  return TRANSITIONS[current].includes(next) ? next : current;
}

export function downloadPercent(received, total) {
  if (!Number.isFinite(received) || received <= 0) return 0;
  if (!Number.isFinite(total) || total <= 0) return null; // unknown size
  return Math.min(100, Math.floor((received / total) * 100));
}

// tinyasr word events: {type:"commit",words}, {type:"replace",words},
// {type:"partial",open,tail}. A word is {text, join?, start?, end?};
// `join` means no space before it (Burmese syllable joining).
export function wordsToText(words) {
  if (!Array.isArray(words)) return "";
  let out = "";
  for (const w of words) {
    if (!w || typeof w.text !== "string") continue;
    if (w.text === "\n" || w.text === "\n\n") { out += w.text; continue; }
    out += (out && !out.endsWith("\n") && !w.join ? " " : "") + w.text;
  }
  return out;
}

export function createTranscript() {
  return { committed: [], open: [], tail: [] };
}

export function applySttEvent(transcript, event) {
  const t = {
    committed: [...transcript.committed],
    open: [...transcript.open],
    tail: [...transcript.tail],
  };
  if (!event || typeof event.type !== "string") return t;
  if (event.type === "commit" && Array.isArray(event.words)) {
    t.committed.push(...event.words);
    t.open = [];
    t.tail = [];
  } else if (event.type === "replace" && Array.isArray(event.words)) {
    t.committed = [...event.words];
    t.open = [];
    t.tail = [];
  } else if (event.type === "partial") {
    t.open = Array.isArray(event.open) ? [...event.open] : [];
    t.tail = Array.isArray(event.tail) ? [...event.tail] : [];
  }
  return t;
}

export function transcriptText(transcript, { partial = true } = {}) {
  const committed = wordsToText(transcript.committed);
  if (!partial) return committed.trim();
  const rest = wordsToText([...transcript.open, ...transcript.tail]);
  const joined = committed && rest && !committed.endsWith("\n")
    ? `${committed} ${rest}`
    : committed + rest;
  return joined.trim();
}

// Put recognized text after whatever the user had already typed, without
// eating their text or doubling spaces.
export function mergeTranscript(existing, recognized) {
  const base = typeof existing === "string" ? existing : "";
  const add = typeof recognized === "string" ? recognized.trim() : "";
  if (!add) return base;
  if (!base.trim()) return add;
  return base.endsWith(" ") || base.endsWith("\n") ? base + add : `${base} ${add}`;
}

const BURMESE_DIGITS = /[၀-၉]/;
const ARABIC_DIGITS = /[0-9]/;
// Burmese number words that commonly carry money amounts. Presence of any
// of these means the user should eyeball the figure before sending.
const NUMBER_WORDS = [
  "သိန်း", "သောင်း", "ထောင်", "ကျပ်", "ပြား",
  "တစ်", "နှစ်", "သုံး", "လေး", "ငါး", "ခြောက်", "ခုနစ်", "ရှစ်", "ကိုး", "ဆယ်", "ရာ",
];

export function detectNumbers(text) {
  if (typeof text !== "string" || !text) return { hasNumbers: false, matches: [] };
  const matches = [];
  for (const m of text.matchAll(/[၀-၉0-9][၀-၉0-9,.\/]*/g)) matches.push(m[0]);
  for (const word of NUMBER_WORDS) {
    if (text.includes(word)) matches.push(word);
  }
  return {
    hasNumbers: matches.length > 0 || BURMESE_DIGITS.test(text) || ARABIC_DIGITS.test(text),
    matches: [...new Set(matches)],
  };
}

export const STT_MESSAGES = Object.freeze({
  downloading: "အသံမှတ်မိတဲ့ model ဒေါင်းလုပ်ဆွဲနေပါတယ် (ပထမတစ်ခါပဲ၊ ပြီးရင် offline ရပါပြီ)",
  loading: "Model ပြင်ဆင်နေပါတယ်…",
  listening: "နားထောင်နေပါတယ် — ပြောပါ၊ ပြီးရင် mic ကို ထပ်နှိပ်ပါ",
  processing: "စာသားပြောင်းနေပါတယ်…",
  numberHint: "ဂဏန်းပါပါတယ် — ပို့ခင် ဂဏန်းမှန်မမှန် စစ်ဆေးပါ",
  permissionDenied: "Mic ခွင့်ပြုချက် မရပါ။ Browser settings မှာ microphone ကို ခွင့်ပြုပြီး ပြန်ကြိုးစားပါ။",
  noMic: "Mic မတွေ့ပါ။ Mic ပါတဲ့ device နဲ့ ပြန်ကြိုးစားပါ။",
  downloadFailed: "Model ဒေါင်းလုပ်မရပါ။ Internet စစ်ဆေးပြီး ပြန်ကြိုးစားပါ။",
  unsupported: "ဒီ browser မှာ offline အသံစနစ် မထောက်ပံ့ပါ။ Chrome/Edge အသစ်နဲ့ ပြန်ကြိုးစားပါ။",
  generic: "အသံစနစ် အလုပ်မလုပ်ပါ။ ပြန်ကြိုးစားကြည့်ပါ။",
});
