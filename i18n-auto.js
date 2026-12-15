const AUTO_TRANSLATE_API = "http://localhost:3000/api/translate";
const BASE_LANG = "es";
const memoryCache = {};
const baseSnapshots = new WeakMap();

function getCacheKey(lang) {
  return `ccr_auto_i18n_${lang}`;
}

function readLangCache(lang) {
  if (memoryCache[lang]) return memoryCache[lang];
  try {
    const raw = localStorage.getItem(getCacheKey(lang));
    memoryCache[lang] = raw ? JSON.parse(raw) : {};
  } catch {
    memoryCache[lang] = {};
  }
  return memoryCache[lang];
}

function writeLangCache(lang, dict) {
  memoryCache[lang] = dict;
  try {
    localStorage.setItem(getCacheKey(lang), JSON.stringify(dict));
  } catch {}
}

function snapshotBaseTexts(root = document.body) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent) continue;
    const tag = parent.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "CODE" || tag === "TEXTAREA") continue;
    const trimmed = node.nodeValue.trim();
    if (!trimmed) continue;
    if (!baseSnapshots.has(node)) {
      baseSnapshots.set(node, node.nodeValue);
    }
  }

  root.querySelectorAll("[placeholder]").forEach(el => {
    if (!el.dataset.basePlaceholder) {
      el.dataset.basePlaceholder = el.getAttribute("placeholder");
    }
  });

  root.querySelectorAll("[title]").forEach(el => {
    if (!el.dataset.baseTitle) {
      el.dataset.baseTitle = el.getAttribute("title");
    }
  });
}

function collectMissingTexts(lang, root = document.body) {
  snapshotBaseTexts(root);
  const cache = readLangCache(lang);
  const missing = new Set();

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const base = baseSnapshots.get(node);
    if (!base) continue;
    const clean = base.trim();
    if (clean && !cache[clean]) {
      missing.add(clean);
    }
  }

  root.querySelectorAll("[placeholder]").forEach(el => {
    const base = el.dataset.basePlaceholder;
    if (base && !cache[base]) missing.add(base);
  });

  root.querySelectorAll("[title]").forEach(el => {
    const base = el.dataset.baseTitle;
    if (base && !cache[base]) missing.add(base);
  });

  return Array.from(missing);
}

function applyCachedTranslations(lang, root = document.body) {
  if (lang === BASE_LANG) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (baseSnapshots.has(node)) {
        node.nodeValue = baseSnapshots.get(node);
      }
    }
    root.querySelectorAll("[placeholder]").forEach(el => {
      if (el.dataset.basePlaceholder) el.setAttribute("placeholder", el.dataset.basePlaceholder);
    });
    root.querySelectorAll("[title]").forEach(el => {
      if (el.dataset.baseTitle) el.setAttribute("title", el.dataset.baseTitle);
    });
    return;
  }

  const cache = readLangCache(lang);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const base = baseSnapshots.get(node);
    if (!base) continue;
    const clean = base.trim();
    if (cache[clean]) {
      node.nodeValue = base.replace(clean, cache[clean]);
    }
  }

  root.querySelectorAll("[placeholder]").forEach(el => {
    const base = el.dataset.basePlaceholder;
    if (base && cache[base]) el.setAttribute("placeholder", cache[base]);
  });

  root.querySelectorAll("[title]").forEach(el => {
    const base = el.dataset.baseTitle;
    if (base && cache[base]) el.setAttribute("title", cache[base]);
  });
}

async function autoTranslatePage(targetLang, root = document.body) {
  const lang = (targetLang || BASE_LANG).toLowerCase().split("-")[0];
  applyCachedTranslations(lang, root);
  if (lang === BASE_LANG) return;

  const missing = collectMissingTexts(lang, root);
  if (missing.length === 0) return;

  try {
    const res = await fetch(AUTO_TRANSLATE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetLang: lang, sourceLang: BASE_LANG, texts: missing })
    });
    if (!res.ok) return;
    const data = await res.json();
    if (!Array.isArray(data.translations)) return;

    const cache = readLangCache(lang);
    missing.forEach((orig, idx) => {
      if (data.translations[idx]) {
        cache[orig] = data.translations[idx];
      }
    });
    writeLangCache(lang, cache);
    applyCachedTranslations(lang, root);
  } catch {}
}

async function translateDynamicText(text, targetLang) {
  const lang = (targetLang || BASE_LANG).toLowerCase().split("-")[0];
  if (!text || lang === BASE_LANG) return text;

  const cache = readLangCache(lang);
  if (cache[text]) return cache[text];

  try {
    const res = await fetch(AUTO_TRANSLATE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetLang: lang, sourceLang: BASE_LANG, texts: [text] })
    });
    if (!res.ok) return text;
    const data = await res.json();
    const translated = (data.translations && data.translations[0]) || text;
    cache[text] = translated;
    writeLangCache(lang, cache);
    return translated;
  } catch {
    return text;
  }
}

export { autoTranslatePage, translateDynamicText };