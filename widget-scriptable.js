// Habit Tracker — widget Scriptable (v2 : cocher depuis le widget)
// Lit et écrit dans la synchro (Gist GitHub) du tracker.

const URL_APP = "https://modoulaelbou-cyber.github.io/habit-tracker/";
const KT = "habit-tracker-token", KG = "habit-tracker-gist";
const DESC = "habit-tracker-data", FILE = "habit-tracker.json";
const C = {
  bg: new Color("#0a1730"), panel: new Color("#102544"), txt: new Color("#e8f0ff"),
  mut: new Color("#8fa8cf"), acc: new Color("#4da3ff"), line: new Color("#1f3b66")
};
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.documentsDirectory(), "habit-tracker-cache.json");
const RUN = "scriptable:///run/" + encodeURIComponent(Script.name());

// ---------- Jeton ----------
async function askToken() {
  const a = new Alert();
  a.title = "Jeton GitHub";
  a.message = "Colle le même jeton ghp_ que dans le tracker (permission gist).";
  a.addSecureTextField("ghp_...");
  a.addAction("Enregistrer");
  a.addCancelAction("Annuler");
  if (await a.present() === -1) return null;
  const t = a.textFieldValue(0).trim();
  if (!t) return null;
  Keychain.set(KT, t);
  if (Keychain.contains(KG)) Keychain.remove(KG);
  return t;
}
async function needToken() {
  if (Keychain.contains(KT)) return Keychain.get(KT);
  const t = config.runsInApp ? await askToken() : null;
  if (!t) throw new Error("Ouvre Scriptable et lance le script pour coller ton jeton");
  return t;
}

// ---------- GitHub ----------
async function gh(path, token, method, body) {
  const r = new Request("https://api.github.com" + path);
  r.headers = { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "Content-Type": "application/json" };
  if (method) r.method = method;
  if (body) r.body = JSON.stringify(body);
  const j = await r.loadJSON();
  const s = r.response.statusCode;
  if (s === 401) throw new Error("Jeton invalide ou expiré");
  if (s >= 400) throw new Error("Erreur GitHub " + s);
  return j;
}
async function gistId(token) {
  if (Keychain.contains(KG)) return Keychain.get(KG);
  const list = await gh("/gists?per_page=100", token);
  const g = list.find(x => x.description === DESC && x.files && x.files[FILE]);
  if (!g) throw new Error("Synchro introuvable : active ☁ dans le tracker");
  Keychain.set(KG, g.id);
  return g.id;
}
async function load(token) {
  const id = await gistId(token);
  let g;
  try { g = await gh("/gists/" + id, token); }
  catch (e) { Keychain.remove(KG); throw e; }
  const f = g.files[FILE];
  let c = f.content;
  if (f.truncated) c = await new Request(f.raw_url).loadString();
  fm.writeString(CACHE, c);
  return JSON.parse(c);
}
async function save(state, token) {
  const id = await gistId(token);
  const files = {}; files[FILE] = { content: JSON.stringify(state) };
  await gh("/gists/" + id, token, "PATCH", { files });
  fm.writeString(CACHE, JSON.stringify(state));
}

// ---------- Calculs ----------
const pad = n => String(n).padStart(2, "0");
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = key(new Date());
const wdOf = k => (new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getDay() + 6) % 7;
const active = (h, k) => !h.days || h.days.includes(wdOf(k));
const optDay = (h, k) => !!(h.opt && h.opt.includes(wdOf(k)));

function pastKeys() {
  const a = [], d = new Date(2026, 9, 1), end = new Date(2027, 8, 30);
  while (d <= end && key(d) <= TODAY) { a.push(key(d)); d.setDate(d.getDate() + 1); }
  return a;
}
function compute(state) {
  const done = state.done || {};
  const stored = (k, id) => (done[k] || []).includes(id);
  const kids = id => state.habits.filter(x => x.parent === id);
  const isDone = (k, id) => stored(k, id) || kids(id).some(c => stored(k, c.id));
  const ALL = pastKeys();
  const top = state.habits.filter(h => !h.parent || !state.habits.some(p => p.id === h.parent && !p.parent));
  const habits = top.flatMap(h => [h, ...kids(h.id)]).map(h => {
    const past = ALL.filter(k => active(h, k));
    let best = 0, run = 0;
    for (const k of past) { if (isDone(k, h.id)) { run++; best = Math.max(best, run); } else if (!optDay(h, k)) run = 0; }
    let i = past.length - 1, cur = 0;
    if (i >= 0 && past[i] === TODAY && !isDone(TODAY, h.id)) i--;
    while (i >= 0) { if (isDone(past[i], h.id)) cur++; else if (!optDay(h, past[i])) break; i--; }
    return { id: h.id, name: (h.parent ? "↳ " : "") + h.name, today: active(h, TODAY), opt: optDay(h, TODAY), auto: kids(h.id).length > 0, ok: isDone(TODAY, h.id), cur, best };
  });
  const todayList = habits.filter(h => h.today && !h.auto);
  const counted = habits.filter(h => h.today && (!h.opt || h.ok));
  return {
    habits, todayList,
    doneN: counted.filter(h => h.ok).length,
    need: counted.length,
    left: todayList.filter(h => !h.ok && !h.opt),
    top: [...habits].sort((a, b) => b.cur - a.cur)[0]
  };
}
function toggle(state, id) {
  state.done = state.done || {}; state.dt = state.dt || {};
  const a = state.done[TODAY] || (state.done[TODAY] = []);
  const i = a.indexOf(id);
  if (i >= 0) a.splice(i, 1); else a.push(id);
  if (!a.length) delete state.done[TODAY];
  state.dt[TODAY] = Date.now();
}

// ---------- Dessin ----------
function bar(p, w, h) {
  const c = new DrawContext();
  c.size = new Size(w, h); c.opaque = false; c.respectScreenScale = true;
  const r = h / 2;
  let path = new Path(); path.addRoundedRect(new Rect(0, 0, w, h), r, r);
  c.addPath(path); c.setFillColor(C.line); c.fillPath();
  if (p > 0) {
    path = new Path(); path.addRoundedRect(new Rect(0, 0, Math.max(h, w * p), h), r, r);
    c.addPath(path); c.setFillColor(C.acc); c.fillPath();
  }
  return c.getImage();
}
function text(stack, s, size, color, bold) {
  const t = stack.addText(s);
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color; t.lineLimit = 1; t.minimumScaleFactor = 0.6;
  return t;
}
function header(stack, d) {
  text(stack, "AUJOURD'HUI", 10, C.mut, true);
  const row = stack.addStack(); row.bottomAlignContent();
  text(row, `${d.doneN}`, 34, C.txt, true);
  text(row, ` /${d.need}`, 16, C.mut, true);
  stack.addSpacer(4);
  const img = stack.addImage(bar(d.need ? d.doneN / d.need : 0, 120, 8));
  img.imageSize = new Size(120, 8);
}
function topStreak(stack, d) {
  if (d.top && d.top.cur > 0) {
    text(stack, `🔥 ${d.top.cur} j`, 13, C.acc, true);
    text(stack, d.top.name, 11, C.mut);
  } else text(stack, "🔥 Aucune série en cours", 11, C.mut);
}
// une ligne touchable : coche / décoche l'habitude
function row(parent, h, size) {
  const r = parent.addStack(); r.centerAlignContent();
  r.url = `${RUN}?toggle=${encodeURIComponent(h.id)}`;
  text(r, !h.today ? "–" : h.ok ? "✓" : "○", size + 1, h.ok ? C.acc : C.mut, true).minimumScaleFactor = 1;
  r.addSpacer(6);
  text(r, h.name, size, h.today ? C.txt : C.mut);
  return r;
}

function build(d, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = `${RUN}?menu=1`;          // toucher ailleurs = liste pour cocher
  w.setPadding(14, 14, 14, 14);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (family === "small") {
    header(w, d);
    w.addSpacer();
    topStreak(w, d);
  } else if (family === "large") {
    header(w, d);
    w.addSpacer(10);
    for (const h of d.habits) {
      const r = row(w, h, 13);
      if (h.auto) r.url = `${RUN}?menu=1`;
      r.addSpacer();
      text(r, h.cur > 0 ? `🔥 ${h.cur}` : "", 12, C.acc, true);
      w.addSpacer(5);
    }
    w.addSpacer();
  } else {
    const main = w.addStack();
    const left = main.addStack(); left.layoutVertically();
    header(left, d);
    left.addSpacer();
    topStreak(left, d);
    main.addSpacer(14);
    const right = main.addStack(); right.layoutVertically();
    text(right, d.left.length ? "TOUCHE POUR COCHER" : "TOUT EST FAIT 💪", 10, C.mut, true);
    right.addSpacer(4);
    d.left.slice(0, 5).forEach(h => { row(right, h, 12); right.addSpacer(3); });
    if (d.left.length > 5) text(right, `+ ${d.left.length - 5} autres`, 11, C.mut);
    right.addSpacer();
  }
  return w;
}
function errorWidget(msg) {
  const w = new ListWidget();
  w.backgroundColor = C.bg; w.url = RUN;
  text(w, "Habit Tracker", 13, C.txt, true);
  w.addSpacer(4);
  const t = w.addText(msg); t.font = Font.systemFont(11); t.textColor = C.mut;
  return w;
}

// ---------- Actions dans l'app ----------
async function menu(state, token) {
  // liste à cocher, reste ouverte pour en cocher plusieurs
  while (true) {
    const list = compute(state).todayList;
    const a = new Alert();
    a.title = "Aujourd'hui";
    a.message = "Touche une habitude pour la cocher ou la décocher.";
    list.forEach(h => a.addAction((h.ok ? "✓  " : "○  ") + h.name));
    a.addAction("🌐 Ouvrir le tracker");
    a.addAction("🔑 Changer le jeton");
    a.addCancelAction("Fermer");
    const i = await a.presentSheet();
    if (i === -1) return;
    if (i === list.length) { Safari.open(URL_APP); return; }
    if (i === list.length + 1) { await askToken(); return; }
    toggle(state, list[i].id);
    await save(state, token);
  }
}

async function main() {
  const q = args.queryParameters || {};
  const family = config.widgetFamily || "medium";
  try {
    const token = await needToken();
    let state;
    try { state = await load(token); }
    catch (e) {
      if (config.runsInApp || !fm.fileExists(CACHE)) throw e;
      state = JSON.parse(fm.readString(CACHE));
    }
    if (config.runsInApp) {
      if (q.toggle && state.habits.some(h => h.id === q.toggle)) {
        toggle(state, q.toggle);
        await save(state, token);
        const h = compute(state).habits.find(x => x.id === q.toggle);
        const n = new Notification();
        n.title = h.ok ? "✓ Coché" : "○ Décoché";
        n.body = h.name + (h.ok && h.cur > 1 ? ` · 🔥 ${h.cur} jours de suite` : "");
        await n.schedule();
      } else {
        await menu(state, token);
      }
      Script.complete();
      return;
    }
    Script.setWidget(build(compute(state), family));
  } catch (e) {
    if (config.runsInApp) {
      const a = new Alert(); a.title = "Habit Tracker"; a.message = e.message; a.addAction("OK");
      await a.present();
    } else Script.setWidget(errorWidget(e.message));
  }
  Script.complete();
}
await main();
