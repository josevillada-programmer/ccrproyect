const fs = require("fs");
const path = require("path");

const CACHE_FILE = path.resolve("translation-cache.json");

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    }
  } catch {}
  return {};
}

function saveCache(data) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch {}
}

async function translateText(text, sourceLang, targetLang) {
  if (!text || !text.trim() || sourceLang === targetLang) return text;

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(sourceLang)}|${encodeURIComponent(targetLang)}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      const out = json?.responseData?.translatedText;
      if (out && !out.toUpperCase().includes("MYMEMORY WARNING")) {
        return out;
      }
    }
  } catch {}

  return text;
}

function registerTranslateRoute(app) {
  app.post("/api/translate", async (req, res) => {
    const { targetLang, sourceLang = "es", texts = [] } = req.body || {};
    if (!targetLang || !Array.isArray(texts)) {
      return res.status(400).json({ error: "Solicitud inválida" });
    }

    const lang = String(targetLang).toLowerCase().split("-")[0];
    const src = String(sourceLang).toLowerCase().split("-")[0];
    if (lang === src) {
      return res.json({ translations: texts });
    }

    const cache = loadCache();
    cache[lang] = cache[lang] || {};
    let changed = false;

    const translations = await Promise.all(
      texts.map(async (item) => {
        if (cache[lang][item]) return cache[lang][item];
        const translated = await translateText(item, src, lang);
        if (translated && translated !== item) {
          cache[lang][item] = translated;
          changed = true;
        }
        return translated;
      })
    );

    if (changed) saveCache(cache);
    res.json({ translations });
  });
}

module.exports = { registerTranslateRoute };