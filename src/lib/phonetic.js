// Phonetic Bangla typing: Latin letters as typed on an English keyboard -> Bangla, one word at a
// time, with the spellings Avro and Ridmik users know (k ক, kh খ, T ট, t ত, sh শ, S ষ, a া, i ি, I ী,
// O ো, y after a consonant য-ফলা, w ব-ফলা, r র-ফলা, ng ং, ^ ঁ, ` to stop a cluster).
//
// Two consonants with no vowel between join (ক্ত, ন্ড, স্ত) only when they form a real Bangla
// cluster; otherwise the first keeps its vowel, so "ekdin" is একদিন and "korte" is করতে.
// A reph needs it explicitly: "rr" before a consonant (or one of the common pairs: rm, rd, rg, rz,
// rth, rbh, rdh, rsh, rS, rN), so "sordi" is সর্দি and "porzonto" পর্যন্ত, while "dorkar" stays দরকার.

const CONS = {
  k: "ক", kh: "খ", g: "গ", gh: "ঘ", Ng: "ঙ", c: "চ", ch: "ছ", j: "জ", jh: "ঝ", NG: "ঞ",
  T: "ট", Th: "ঠ", D: "ড", Dh: "ঢ", N: "ণ", t: "ত", th: "থ", d: "দ", dh: "ধ", n: "ন",
  p: "প", ph: "ফ", f: "ফ", b: "ব", bh: "ভ", v: "ভ", m: "ম", z: "য", Z: "য", J: "য", r: "র", rr: "র",
  l: "ল", sh: "শ", S: "ষ", Sh: "ষ", s: "স", h: "হ", R: "ড়", Rh: "ঢ়", Y: "য়", y: "য়", w: "ও",
  q: "ক", x: "ক্স", kkh: "ক্ষ", kSh: "ক্ষ", kS: "ক্ষ", "t``": "ৎ",
  ngk: "ঙ্ক", ngkh: "ঙ্খ", ngg: "ঙ্গ", nggh: "ঙ্ঘ",
};
// [on its own, after a consonant]
const VOW = {
  o: ["অ", ""], a: ["আ", "া"], A: ["আ", "া"], i: ["ই", "ি"], I: ["ঈ", "ী"], ee: ["ঈ", "ী"], u: ["উ", "ু"], U: ["ঊ", "ূ"],
  oo: ["উ", "ু"], e: ["এ", "ে"], E: ["এ", "ে"], oi: ["ঐ", "ৈ"], OI: ["ঐ", "ৈ"], ou: ["ঔ", "ৌ"], OU: ["ঔ", "ৌ"],
  O: ["ও", "ো"], rri: ["ঋ", "ৃ"],
};
const SIGN = { ng: "ং", "^": "ঁ", ":": "ঃ", ",,": "্", "$": "৳" };
const DIGITS = "০১২৩৪৫৬৭৮৯";

// Pairs that join with a hasanta (first consonant -> second ones).
const JOIN = {
  k: "k T t m l s S", g: "g dh n m l", gh: "n", Ng: "k kh g gh", c: "c ch NG", j: "j jh NG", NG: "c ch j jh",
  T: "T", D: "D", N: "T Th D Dh N m", t: "t th n m", d: "d dh bh m", dh: "n",
  n: "t th d dh n m s T Th D Dh", p: "t p n l s", ph: "l", f: "l", b: "d b j l dh", m: "p ph b bh m l n",
  l: "k g p T D l m", sh: "c ch n m l", S: "k T Th N p ph m", s: "k kh T t th n p ph m l", h: "n N m l",
  r: "m d dh g bh th sh S N", kkh: "m", kSh: "m",
};
const joins = new Set(Object.entries(JOIN).flatMap(([a, bs]) => bs.split(" ").map((b) => `${a}|${b}`)));

// Upper case only means something for these letters (as in Avro); other capitals are read as lower case.
const CASED = new Set("oiudgjnrstyzOIUDGJNRSTYZAE".split(""));
const fix = (s) => [...s].map((c) => (/[A-Z]/.test(c) && !CASED.has(c) ? c.toLowerCase() : c)).join("");

const KEYS = [...new Set([...Object.keys(CONS), ...Object.keys(VOW), ...Object.keys(SIGN), "`"])].sort((a, b) => b.length - a.length);

function tokenize(s) {
  const out = [];
  for (let i = 0; i < s.length;) {
    const key = KEYS.find((k) => s.startsWith(k, i));
    if (key) {
      out.push({ key, kind: key in VOW ? "V" : key in CONS ? "C" : key === "`" ? "SEP" : "S" });
      i += key.length;
    } else {
      out.push({ key: s[i], kind: /\d/.test(s[i]) ? "D" : "X" });
      i++;
    }
  }
  return out;
}

/** Latin as typed -> Bangla. Anything it does not know passes through unchanged. */
export function toBangla(latin) {
  const toks = tokenize(fix(latin));
  let out = "";
  let prev = null; // the previous token, or null at the start of a word
  toks.forEach((t, i) => {
    const next = toks[i + 1];
    if (t.kind === "S" && t.key === "ng" && next?.kind === "V") t = { key: "Ng", kind: "C" }; // bangali -> বাঙালি
    if (t.kind === "V") {
      const [own, kar] = VOW[t.key];
      if (prev?.kind === "C") out += kar;
      else out += t.key === "o" && prev?.kind === "V" ? "ও" : own;
    } else if (t.kind === "C") {
      const afterC = prev?.kind === "C";
      if (afterC && (t.key === "y" || t.key === "z" || t.key === "Z")) out += "্য";
      else if (afterC && t.key === "w") out += "্ব";
      else if (afterC && t.key === "r" && prev.key !== "r" && prev.key !== "rr") out += "্র";
      else if (t.key === "w" && next?.kind === "V") out += "ওয়"; // awaj -> আওয়াজ
      else {
        if (afterC && (prev.key === "rr" || joins.has(`${prev.key}|${t.key}`))) out += "্";
        out += t.key === "x" && !prev ? "এক্স" : CONS[t.key];
      }
    } else if (t.kind === "S") out += SIGN[t.key];
    else if (t.kind === "D") out += DIGITS[+t.key];
    else if (t.kind === "X") out += t.key;
    prev = t;
  });
  return out;
}

/** Characters that are part of a word being typed phonetically. */
export const isPhoneticChar = (c) => /^[A-Za-z`^:$]$/.test(c);
export const toBanglaDigit = (c) => (/^\d$/.test(c) ? DIGITS[+c] : c);
