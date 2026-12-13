// App controller: loads data, keeps state, renders views and handles events.
import { getLang, setLang, t } from './i18n.js';
import { periodAt } from './planner.js';
import { setupGames } from './multi.js';
import { createText } from './text.js';
import { gameState, loadState, saveState } from './store.js';
import { decodeProgress, peekProgress } from './progress-code.js';
import { esc } from './dom.js';
import { closeDialog, focusBySelector, keepFocus, openDialog, runUndo, selectorFor, toast, topDialog, trapTab } from './ui.js';
import * as Plan from './views/plan.js';
import * as Dex from './views/dex.js';
import * as Forms from './views/forms.js';
import * as Boxes from './views/boxes.js';
import { positionFor } from './views/boxes.js';
import * as Areas from './views/areas.js';
import * as Detail from './views/detail.js';
import * as Sync from './views/sync.js';
import * as Games from './views/games.js';

const TABS = ['plan', 'dex', 'boxes', 'forms', 'areas'];
const VIEWS = { plan: Plan, dex: Dex, boxes: Boxes, forms: Forms, areas: Areas };
const $ = (id) => document.getElementById(id);
// 24px line icons for the tabs (shown above the label in the phone tab bar)
const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TAB_ICONS = {
  plan: icon('<circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="5" r="2.2"/><path d="M8.2 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.8"/>'),
  dex: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h6m6 0h6"/><circle cx="12" cy="12" r="3"/>'),
  boxes: icon('<rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>'),
  forms: icon('<circle cx="7.5" cy="7.5" r="4"/><path d="M16.5 3.5l4.5 7.5h-9z"/><rect x="13" y="14" width="7" height="7" rx="1.5"/><path d="M4 20l3.5-6 3.5 6z"/>'),
  areas: icon('<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14m6-12v14"/>'),
};

// ---------------------------------------------------------------- data sources
// The single-file build embeds everything in <script type="application/json"> tags; the website fetches files.
const embedCache = new Map();
function embedded(id) {
  if (!embedCache.has(id)) {
    const el = document.getElementById(id);
    embedCache.set(id, el ? JSON.parse(el.textContent) : null);
  }
  return embedCache.get(id);
}
const EMBEDDED = !!document.getElementById('ld-index');
async function fetchJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
const loadIndex = () => embedded('ld-index') || fetchJSON('data/index.json');
const loadGameData = (id) => embedded(`ld-data-${id}`) || fetchJSON(`data/${id}.json`);
const loadAvailability = () => embedded('ld-avail') || fetchJSON('data/availability.json').catch(() => null);
// absolute URL: a relative url() inside a CSS variable resolves against the stylesheet, not the page
const spriteURL = (set) => (embedded('ld-sprites') || {})[set] || new URL(`sprites/${set}.webp`, document.baseURI).href;

// ------------------------------------------------------------------------ state
let index, avail;
const state = loadState('platinum');
// ------------------------------------------------------------------- addresses
// English at the root, Spanish under es/, and an About page in each: /, /es/, /about/, /es/about/ (the same scheme
// as erickdonado.com). The build writes a page for each with a <base> at the root, so ROOT is the app's root
// everywhere. The app moves between them without reloading. The single offline file has no addresses.
const ROOT = EMBEDDED ? '/' : new URL('.', document.baseURI).pathname;
// moving between addresses changes the page's URL, so pin relative URLs (data/, sprites/, sw.js) to the root
if (!EMBEDDED) {
  const base = document.querySelector('base') || document.head.appendChild(document.createElement('base'));
  base.href = new URL(ROOT, location.href).href;
}
function readRoute() {
  const rest = location.pathname.startsWith(ROOT) ? location.pathname.slice(ROOT.length) : '';
  const parts = rest.split('/').filter(Boolean);
  return { lang: parts[0] === 'es' ? 'es' : 'en', about: parts.includes('about') };
}
const pathFor = ({ lang, about }) => `${ROOT}${lang === 'es' ? 'es/' : ''}${about ? 'about/' : ''}`;
// the canonical address follows the page shown (the static one is right for the page as loaded)
function syncCanonical() {
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical && !EMBEDDED) canonical.href = new URL(pathFor(route), canonical.href).href;
}
let route = EMBEDDED ? { lang: state.lang, about: false } : readRoute();
if (!EMBEDDED) {
  // on arrival a visitor goes to their language (the one saved, first taken from the browser); crawlers keep the
  // address, as Google renders pages with an English browser
  if (route.lang !== state.lang && !/bot|crawl|spider|slurp|google|bing|yandex|baidu|lighthouse|facebookexternalhit/i.test(navigator.userAgent)) {
    route.lang = state.lang;
    history.replaceState(history.state, '', pathFor(route) + location.search + location.hash);
    syncCanonical();
  }
  state.lang = route.lang;
}
setLang(state.lang);
let ctx = null;
const dataCache = new Map();
let installPrompt = null;
let menuDraft = null; // edits in the My games menu until saved
const metaOf = (id) => index.games.find((g) => g.id === id);

function save() {
  if (ctx) ctx.gs.caught = [...ctx.caught];
  saveState(state);
}

// tabs that have something to show for this game (HOME has no places, Gen 1 has no forms)
function tabsFor(data) {
  return TABS.filter((k) => !(k === 'areas' && !data.areas.length) && !(k === 'forms' && !data.forms.length));
}

function buildCtx(data) {
  const gs = gameState(state, data.game.id);
  const G = data.game;
  if (!G.regionalSize || G.regionalSize >= G.natMax) gs.scope = 'national';
  // other games you own, newest generation first; each reaches the main game along the transfer chain
  const ownedIds = (state.owned || []).filter((id) => id !== G.id && dataCache.has(id) && metaOf(id) && !metaOf(id).home)
    .sort((a, b) => metaOf(b).gen - metaOf(a).gen || index.games.indexOf(metaOf(a)) - index.games.indexOf(metaOf(b)));
  const { P, sources, M } = setupGames(data, ownedIds.map((id) => dataCache.get(id)), state.hw,
    (id) => gameState(state, id).starters);
  for (const src of sources) src.T = createText(src.data);
  const T = createText(data);
  const prev = ctx && ctx.data === data ? ctx : null;
  const c = {
    index, data, P, T, M, state, gs, avail, embedded: EMBEDDED, metaOf,
    caught: new Set(gs.caught.map(String)),
    current: prev ? prev.current : null,
    openAreas: prev ? prev.openAreas : new Set(),
    ui: prev ? prev.ui : { dexQuery: '', dexFilter: 'all', dexShow: 'all', areaQuery: '', syncMsg: '', pasteDraft: '', syncOpen: false, prefsOpen: false,
      boxGaps: false, slotIdx: 0, setupOpen: undefined, boxOptsOpen: false },
    now: new Date(),
    get lang() { return getLang(); },
    get period() { return periodAt(this.now, G.clock); },
    tabs: tabsFor(data),
    areaSpecies: P.areaSpecies(),
    inScope: (s) => gs.scope === 'national' || s.rd != null,
    dexNo: (s) => (gs.scope === 'regional' && s.rd != null ? s.rd : s.id),
  };
  c.scopeList = () => data.species.filter(c.inScope);
  return c;
}

function rebuildPlanner() {
  ctx = buildCtx(ctx.data);
}

async function switchGame(id, { keepScroll = false } = {}) {
  let meta = metaOf(id);
  if (!meta || !meta.main) meta = metaOf(index.default);
  state.game = meta.id;
  for (const gid of [meta.id, ...(state.owned || []).filter((x) => metaOf(x) && !metaOf(x).home)]) {
    const m = metaOf(gid);
    if (!m || dataCache.has(gid)) continue;
    $('tabs-body').innerHTML = `<div class="empty loading">${esc(t('loading', { game: m.name[getLang()] || m.name.en }))}</div>`;
    try {
      dataCache.set(gid, await loadGameData(gid));
    } catch (err) {
      if (gid === meta.id) {
        $('tabs-body').innerHTML = `<div class="empty error">${esc(t('load.error', { game: m.name[getLang()] || m.name.en }))}</div>`;
        return;
      }
    }
  }
  const data = dataCache.get(meta.id);
  ctx = null;
  ctx = buildCtx(data);
  document.documentElement.style.setProperty('--sheet', `url("${spriteURL(data.game.sprites)}")`);
  save();
  renderAll();
  if (!keepScroll) window.scrollTo(0, 0);
}

// ---------------------------------------------------------------------- render
const GEAR = icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');
const narrow = () => matchMedia('(max-width: 1099.98px)').matches;
// the single offline file carries the logo inline, as its favicon
const LOGO = EMBEDDED ? document.querySelector('link[rel="icon"]')?.href : 'icons/icon.svg';

// the controls that live inline on wide screens and in the Settings sheet on phones
function prefControls(where) {
  const { gs, data } = ctx;
  const G = data.game;
  const region = t(`region.${G.region}`);
  const scopes = G.regionalSize && G.regionalSize < G.natMax
    ? `<div class="seg" role="group" aria-label="${esc(t('scope.label'))}"><button data-action="scope" data-scope="regional" aria-pressed="${gs.scope === 'regional'}">${esc(t('scope.regional', { region, n: G.regionalSize }))}</button><button data-action="scope" data-scope="national" aria-pressed="${gs.scope === 'national'}">${esc(t('scope.national', { n: G.natMax }))}</button></div>` : '';
  const lang = `<div class="seg" role="group" aria-label="${esc(t('lang.label'))}"><button data-action="lang" data-lang="en" aria-pressed="${getLang() === 'en'}" lang="en">EN</button><button data-action="lang" data-lang="es" aria-pressed="${getLang() === 'es'}" lang="es">ES</button></div>`;
  const hide = `<label class="chk"><input type="checkbox" id="hideCaught-${where}" data-action="hide" ${state.hide ? 'checked' : ''}> ${t('hide.boxed')}</label>`;
  const install = installPrompt ? `<button class="btn small primary" data-action="install">${t('install.button')}</button>` : '';
  return { scopes, lang, hide, install };
}

function headerHTML() {
  const { T, data } = ctx;
  const game = T.game();
  const list = ctx.scopeList();
  const boxed = list.filter((s) => ctx.caught.has(String(s.id))).length;
  const reach = list.filter((s) => { const b = ctx.M.best(s.id); return b && (b.via || !b.o.ext); }).length;
  const owned = (state.owned || []).filter((id) => id !== data.game.id && metaOf(id) && !metaOf(id).home).length;
  const fc = Forms.formCounts(ctx);
  const pct = list.length ? (100 * boxed) / list.length : 0;
  const pctText = pct > 0 && pct < 1 ? '<1' : String(Math.floor(pct));
  const p = prefControls('bar');
  const sub = `${t(ctx.M.sources.length ? 'progress.possibleWith' : 'progress.possible', { n: reach, game })}${fc.b ? ` · ${t('progress.forms', { a: fc.a, b: fc.b })}` : ''}`;
  const myGames = (id, cls) => `<button class="btn small mygames ${cls}" id="${id}" data-action="menu-open">${esc(game)}${owned ? ` <span class="more">+${owned}</span>` : ''} · ${t('menu.button')}</button>`;
  // app bar: the logo, the name, progress as a ring, and (on wide screens) the games and About
  const brand = `<div class="brand"><img class="logo" src="${LOGO}" alt="" width="36" height="36"><h1>Living Dex Planner</h1></div>
    <div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="${list.length}" aria-valuenow="${boxed}" aria-label="${esc(t('progress.boxed'))}" aria-valuetext="${boxed} / ${list.length} · ${pctText}%">
      <svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle class="ring-bg" cx="20" cy="20" r="16" pathLength="100"/><circle class="ring-fg" cx="20" cy="20" r="16" pathLength="100" stroke-dasharray="${Math.max(pct, 0.5).toFixed(2)} 100"/></svg>
      <span class="prog-text"><b>${boxed} <small>/ ${list.length}<span class="prog-word"> ${t('progress.boxed')}</span></small> <span class="prog-pct">${pctText}%</span></b><small class="prog-sub">${esc(sub)}</small></span>
    </div>
    <div class="appbar-act">${myGames('mygames-top', '')}<a class="btn small ghost" href="${aboutHref()}" data-action="about-open">${t('about.short')}</a></div>`;
  const nav = `<div class="controls">
      <div class="tabs" role="tablist" aria-label="${esc(t('nav.label'))}">${ctx.tabs.map((k) => `<button role="tab" id="tab-${k}" data-action="tab" data-tab="${k}" aria-selected="${state.tab === k}" aria-controls="tabs-body" tabindex="${state.tab === k ? 0 : -1}">${TAB_ICONS[k]}<span>${t(`tab.${k}`)}</span></button>`).join('')}</div>
      <div class="opt">
        ${myGames('mygames-nav', 'phone-only')}
        <span class="wide-only">${p.scopes}${p.hide}${p.lang}<button class="btn small" data-action="sync-open">${t('sync.button')}</button>${p.install}</span>
        <button class="btn small phone-only prefsbtn" data-action="prefs-open" aria-haspopup="dialog">${GEAR}${t('prefs.button')}</button>
      </div></div>`;
  return { brand, nav };
}

function prefsHTML() {
  const p = prefControls('sheet');
  return `<div class="sheet-in" role="dialog" aria-modal="true" aria-labelledby="prefs-title">
    <div class="d-head simple"><h2 id="prefs-title">${t('prefs.title')}</h2><button class="btn primary" data-action="prefs-close">${t('prefs.done')}</button></div>
    <div class="prefs">
      ${p.scopes ? `<div class="pref"><span class="pref-l">${esc(t('scope.label'))}</span>${p.scopes}</div>` : ''}
      <div class="pref"><span class="pref-l">${esc(t('lang.label'))}</span>${p.lang}</div>
      <div class="pref">${p.hide}</div>
      <div class="pref"><span class="pref-l">${t('sync.button')}</span><span class="note">${esc(t('prefs.sync.note'))}</span><div class="row-btns"><button class="btn small" data-action="sync-open">${t('sync.title')}</button>${p.install}</div></div>
      <div class="pref"><a class="btn small" href="${aboutHref()}" data-action="about-open">${t('about.link')} ›</a></div>
    </div></div>`;
}

function renderHeader() {
  const { brand, nav } = headerHTML();
  $('top-in').innerHTML = brand;
  $('nav').innerHTML = nav;
  $('nav').setAttribute('aria-label', t('nav.label'));
  $('skip').textContent = t('skip');
  $('detail').setAttribute('aria-label', t('detail.label'));
  // the static About section (written for search engines and AI assistants) follows the interface language
  for (const b of document.querySelectorAll('[data-block-lang]')) b.hidden = b.dataset.blockLang !== getLang();
  $('about')?.setAttribute('aria-labelledby', `about-${getLang()}`);
  document.title = t('app.tab', { game: ctx.T.game() });
  document.documentElement.lang = getLang();
}
function renderTab() {
  if (!ctx.tabs.includes(state.tab)) state.tab = 'plan';
  const body = $('tabs-body');
  body.setAttribute('role', 'tabpanel');
  body.setAttribute('aria-labelledby', `tab-${state.tab}`);
  body.innerHTML = VIEWS[state.tab].render(ctx);
}
let shownDetail = null;
function renderDetail() {
  const wrap = $('wrap'), box = $('detail'), scrim = $('scrim');
  if (ctx.current == null) {
    wrap.classList.remove('has-detail'); box.innerHTML = ''; scrim.hidden = true; shownDetail = null;
    box.removeAttribute('role'); box.removeAttribute('aria-modal');
    closeDialog(box, { restore: false });
    return;
  }
  const modal = narrow();
  wrap.classList.add('has-detail');
  scrim.hidden = !modal;
  if (modal) { box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); } else { box.removeAttribute('role'); box.removeAttribute('aria-modal'); }
  const y = box.scrollTop;
  box.innerHTML = Detail.render(ctx);
  box.scrollTop = shownDetail === ctx.current ? y : 0;
  shownDetail = ctx.current;
}
function renderSync() {
  const el = $('sync');
  if (!ctx.ui.syncOpen) { el.hidden = true; el.innerHTML = ''; return; }
  el.classList.toggle('again', !el.hidden);
  el.hidden = false;
  el.innerHTML = Sync.render(ctx);
}
function renderPrefs() {
  const el = $('prefs');
  if (!ctx.ui.prefsOpen) { el.hidden = true; el.innerHTML = ''; return; }
  el.classList.toggle('again', !el.hidden);
  el.hidden = false;
  el.innerHTML = prefsHTML();
}
// About is its own page: the static section in index.html, written for first-time visitors, search engines and
// AI assistants, shown in place of the planner
function renderAbout() {
  $('about').classList.toggle('shown', route.about);
  $('wrap').hidden = route.about;
  document.title = route.about ? t('about.title') : t('app.tab', { game: ctx.T.game() });
}
const aboutHref = () => (EMBEDDED ? '#about' : pathFor({ lang: getLang(), about: true }));
let aboutFrom = null; // the control that opened About, to give focus back to

// move to another address (push: as a new history entry, so Back returns), then show it
function go(next, { push = false } = {}) {
  const was = route;
  route = { ...route, ...next };
  if (!EMBEDDED) {
    if (push) history.pushState({ app: true }, '', pathFor(route));
    // a language change drops the 'opened from the planner' mark, so leaving About doesn't go Back into the old language
    else history.replaceState(next.lang ? null : history.state, '', pathFor(route));
  }
  showRoute(was);
}
window.addEventListener('popstate', () => {
  if (EMBEDDED) return;
  const was = route;
  route = readRoute();
  // Back and Forward move between pages, not languages: keep the one chosen last
  if (route.lang !== getLang()) { route.lang = getLang(); history.replaceState(history.state, '', pathFor(route)); }
  showRoute(was);
});
function showRoute(was) {
  if (!ctx) return;
  if (route.lang !== getLang()) { state.lang = route.lang; setLang(route.lang); save(); renderAll(); }
  syncCanonical();
  if (route.about && ctx.current != null) { ctx.current = null; renderDetail(); } // its sheet would cover About
  renderAbout();
  if (was.about === route.about) return;
  if (route.about) { window.scrollTo(0, 0); $(`about-${getLang()}`)?.focus({ preventScroll: true }); return; }
  if (!focusBySelector(aboutFrom)) $('tabs-body').focus({ preventScroll: true });
  aboutFrom = null;
  if (!state.setupDone && !menuDraft) openMenu(true); // arrived on About before the first-run setup
}
function closeAbout() {
  if (!route.about) return;
  if (history.state && history.state.app) history.back(); // opened from the planner: Back undoes it
  else go({ about: false });
}

function renderAll() {
  keepFocus(() => { renderHeader(); renderTab(); renderDetail(); renderSync(); renderPrefs(); renderAbout(); });
}
// re-render after a change without moving the page or the focus
function rerenderInPlace() {
  const y = window.scrollY;
  renderAll();
  window.scrollTo(0, y);
}
function renderMenu() {
  const el = $('games');
  if (!menuDraft) { el.hidden = true; el.innerHTML = ''; return; }
  // each tick re-renders the dialog: keep its scroll position and the focused control
  const scroll = el.querySelector('.sheet-in')?.scrollTop || 0;
  el.classList.toggle('again', !el.hidden);
  el.hidden = false;
  keepFocus(() => { el.innerHTML = Games.render(index, menuDraft); });
  const box = el.querySelector('.sheet-in');
  if (box) box.scrollTop = scroll;
}

// ------------------------------------------------------------------- dialogs
function openMenu(first = false, opener = null) {
  menuDraft = { main: state.game, owned: new Set((state.owned || []).filter((id) => id !== state.game)),
    trade: !!state.hw.trade, gba: !!state.hw.gba, bank: !!state.hw.bank, vc: !!state.hw.vc, first, step: 0 };
  renderMenu();
  openDialog($('games'), opener);
}
// Next and Back: show another step from its top, with the focus on its heading
function menuStep(delta) {
  menuDraft.step = Math.min(Math.max(menuDraft.step + delta, 0), 2);
  $('games').classList.add('again'); // no pop-in animation between steps
  $('games').innerHTML = Games.render(index, menuDraft);
  $('menu-step-h')?.focus();
}
function closeMenu() {
  menuDraft = null; renderMenu(); closeDialog($('games'));
}
async function saveMenu() {
  const d = menuDraft;
  state.owned = [...d.owned].filter((id) => id !== d.main);
  state.hw = { trade: d.trade, gba: d.gba, bank: d.bank, vc: d.vc };
  state.setupDone = true;
  menuDraft = null;
  renderMenu();
  saveState(state);
  await switchGame(d.main);
  closeDialog($('games'));
}
function openSync(opener) {
  ctx.ui.syncOpen = true; ctx.ui.syncMsg = ''; renderSync(); openDialog($('sync'), opener);
}
function closeSync() {
  ctx.ui.syncOpen = false; renderSync(); closeDialog($('sync'));
}
function openPrefs(opener) {
  ctx.ui.prefsOpen = true; renderPrefs(); openDialog($('prefs'), opener);
}
function closePrefs() {
  ctx.ui.prefsOpen = false; renderPrefs(); closeDialog($('prefs'));
}
function openDetail(id, opener) {
  const was = ctx.current;
  ctx.current = id;
  renderDetail();
  if (was == null) openDialog($('detail'), opener, { modal: narrow() });
  $('detail').querySelector('h2')?.focus({ preventScroll: true });
  if (state.tab === 'dex') markCurrent();
}
function closeDetail() {
  ctx.current = null; closeDialog($('detail')); renderDetail();
  if (state.tab === 'dex') markCurrent();
}

// --------------------------------------------------------------------- actions
function keyName(key) {
  if (/^\d+$/.test(key)) return ctx.T.species(+key);
  const f = (ctx.data.forms || []).find((x) => x.key === key);
  return f ? `${ctx.T.species(f.sp)} · ${ctx.T.formName(f)}` : key;
}
function setBoxed(keys, on) {
  for (const k of keys) if (on) ctx.caught.add(String(k)); else ctx.caught.delete(String(k));
  save();
  rerenderInPlace();
}
// an undo that only applies to the game it was made in, and puts focus back where it was
function undoable(fn) {
  const gid = ctx.data.game.id;
  const back = selectorFor(document.activeElement);
  return () => {
    if (!ctx || ctx.data.game.id !== gid) return;
    fn();
    toast(t('toast.undone'));
    if (document.activeElement === document.body || $('toast').contains(document.activeElement)) focusBySelector(back);
  };
}
function toggleBox(key) {
  key = String(key);
  const on = !ctx.caught.has(key);
  setBoxed([key], on);
  toast(t(on ? 'toast.boxed' : 'toast.unboxed', { name: keyName(key) }), { undo: undoable(() => setBoxed([key], !on)), undoLabel: t('toast.undo') });
}
function boxAll(n, mark) {
  const keys = Boxes.boxKeys(ctx, n);
  const before = new Set(keys.filter((k) => ctx.caught.has(k)));
  const changed = keys.filter((k) => before.has(k) !== mark);
  if (!changed.length) return;
  setBoxed(changed, mark);
  toast(t(mark ? 'toast.boxAll' : 'toast.boxClear', { box: t('boxes.box', { n }), n: changed.length }),
    { undo: undoable(() => setBoxed(changed, !mark)), undoLabel: t('toast.undo') });
}
function boxGo(n, { focus = false } = {}) {
  if (n == null) return;
  if (n !== ctx.gs.boxCur) ctx.ui.slotIdx = 0;
  ctx.gs.boxCur = n;
  save();
  keepFocus(renderTab);
  if (focus) $('tabs-body').querySelector('.slot[tabindex="0"]')?.focus();
}
function selectTab(k, { focus = false } = {}) {
  if (route.about) { aboutFrom = `#tab-${ctx.tabs.includes(k) ? k : 'plan'}`; closeAbout(); window.scrollTo(0, 0); }
  state.tab = ctx.tabs.includes(k) ? k : 'plan';
  save();
  renderHeader(); renderTab();
  if (focus) focusBySelector(`#tab-${state.tab}`);
}

function setSyncMsg(msg) {
  ctx.ui.syncMsg = msg;
  const el = $('sync-msg');
  if (el) el.textContent = msg;
}

async function applyCode(code, mode) {
  const peek = peekProgress(code);
  if (!peek || !index.games.some((g) => g.id === peek.game)) { setSyncMsg(t('sync.bad')); return; }
  let switched = false;
  if (peek.game !== ctx.data.game.id) { await switchGame(peek.game, { keepScroll: true }); switched = true; ctx.ui.syncOpen = true; }
  const set = decodeProgress(ctx.data, code);
  if (!set) { setSyncMsg(t('sync.bad')); renderSync(); return; }
  if (mode === 'replace') ctx.caught = set; else for (const k of set) ctx.caught.add(k);
  save();
  ctx.ui.pasteDraft = '';
  const game = ctx.T.game();
  ctx.ui.syncMsg = switched ? t('sync.otherGame', { game }) + ' ' + t('sync.done', { n: set.size, game }) : t('sync.done', { n: set.size, game });
  renderAll();
  if (!$('sync').contains(document.activeElement)) $('sync').querySelector('[data-autofocus]')?.focus();
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    setSyncMsg(t('sync.copied'));
    if (btn) { const old = btn.textContent; btn.textContent = '✓ ' + t('sync.copied'); setTimeout(() => { btn.textContent = old; }, 1500); }
  } catch {
    const ta = $('sync-code');
    if (ta) { ta.focus(); ta.select(); }
    setSyncMsg(t('sync.copyFailed'));
  }
}

function exportFile() {
  const code = $('sync-code').value;
  const blob = new Blob([code + '\n'], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `living-dex-${ctx.data.game.id}-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-action]');
  if (el && el.dataset.action === 'menu-save') { saveMenu(); return; }
  if (el && el.dataset.action === 'menu-close') { closeMenu(); return; }
  // Next and Back sit where the next step's buttons appear: a double-click counts once, so it can't skip a step
  if (el && el.dataset.action === 'menu-next') { if (ev.detail < 2) menuStep(1); return; }
  if (el && el.dataset.action === 'menu-back') { if (ev.detail < 2) menuStep(-1); return; }
  if (el && el.dataset.action === 'menu-open') { openMenu(false, el); return; }
  if (el && el.dataset.action === 'undo') { runUndo(); return; }
  if (ev.target.id === 'skip') { ev.preventDefault(); $('tabs-body').focus(); return; }
  const plain = !(ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button);
  if (el && el.dataset.action === 'about-open' && plain) {
    ev.preventDefault();
    if (ctx && ctx.ui.prefsOpen) closePrefs();
    aboutFrom = selectorFor(document.activeElement === document.body ? el : document.activeElement);
    if (!route.about) go({ about: true }, { push: true });
    return;
  }
  if (el && el.dataset.action === 'about-close' && plain) { ev.preventDefault(); closeAbout(); return; }
  if (el && (el.dataset.action === 'about-open' || el.dataset.action === 'about-close')) return;
  if (!el && ev.target.id === 'games' && menuDraft && !menuDraft.first) { closeMenu(); return; }
  if (!el || !ctx) {
    if (ev.target.id === 'scrim' && ctx) closeDetail();
    if (ev.target.id === 'sync' && ctx) closeSync();
    if (ev.target.id === 'prefs' && ctx) closePrefs();
    return;
  }
  const a = el.dataset.action;
  if (el.tagName === 'SELECT' || el.tagName === 'INPUT' && el.type !== 'button' || el.tagName === 'DETAILS') return;
  switch (a) {
    case 'box': ev.stopPropagation(); toggleBox(el.dataset.key); break;
    case 'open': openDetail(+el.dataset.id, el); break;
    case 'close': closeDetail(); break;
    case 'tab': selectTab(el.dataset.tab, { focus: true }); break;
    case 'slot': {
      const slots = [...el.parentElement.querySelectorAll('button.slot')];
      ctx.ui.slotIdx = Math.max(0, slots.indexOf(el));
      if (state.boxTap === 'open') openDetail(+el.dataset.id, el); else toggleBox(el.dataset.key);
      break;
    }
    case 'box-go': boxGo(+el.dataset.box); break;
    case 'box-all': boxAll(+el.dataset.box, el.dataset.mode === 'mark'); break;
    case 'goto-box': {
      const pos = positionFor(ctx, el.dataset.key);
      if (!pos) break;
      if (narrow()) closeDetail();
      state.tab = 'boxes'; ctx.gs.boxCur = pos.box; ctx.ui.slotIdx = pos.slot - 1; save();
      renderHeader(); renderTab();
      const slot = $('tabs-body').querySelector('.slot[tabindex="0"]');
      if (slot) { slot.focus({ preventScroll: true }); slot.scrollIntoView({ block: 'center' }); }
      break;
    }
    case 'box-tap': state.boxTap = el.dataset.tap; save(); keepFocus(renderTab); break;
    case 'dex-show': ctx.ui.dexShow = el.dataset.show; keepFocus(renderTab); break;
    case 'gates-reset': ctx.gs.gates = {}; save(); rerenderInPlace(); break;
    case 'scope': ctx.gs.scope = el.dataset.scope; save(); renderAll(); break;
    case 'lang': go({ lang: el.dataset.lang }); break;
    case 'prefs-open': openPrefs(el); break;
    case 'prefs-close': closePrefs(); break;
    case 'sync-open': {
      // from the Settings sheet: close it first, and give focus back to the Settings button afterwards
      if (ctx.ui.prefsOpen) { closePrefs(); openSync($('nav').querySelector('[data-action="prefs-open"]')); } else openSync(el);
      break;
    }
    case 'sync-close': closeSync(); break;
    case 'sync-copy': copyText($('sync-code').value, el); break;
    case 'sync-copy-link': copyText(`${location.origin}${EMBEDDED ? location.pathname : pathFor({ lang: getLang(), about: false })}#import=${$('sync-code').value}`, el); break;
    case 'sync-export': exportFile(); break;
    case 'sync-merge': case 'sync-replace': applyCode($('sync-paste').value, a === 'sync-replace' ? 'replace' : 'merge'); break;
    case 'install':
      if (installPrompt) { installPrompt.prompt(); installPrompt = null; renderAll(); }
      break;
    default: break;
  }
});

function markCurrent() {
  for (const c of document.querySelectorAll('.card-hit[aria-current]')) c.removeAttribute('aria-current');
  if (ctx.current != null) document.querySelector(`.card-hit[data-id="${ctx.current}"]`)?.setAttribute('aria-current', 'true');
}

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (menuDraft && el.dataset.action && el.dataset.action.startsWith('menu-')) {
    if (el.dataset.action === 'menu-main') { menuDraft.main = el.value; menuDraft.owned.delete(el.value); }
    if (el.dataset.action === 'menu-own') { if (el.checked) menuDraft.owned.add(el.value); else menuDraft.owned.delete(el.value); }
    if (el.dataset.action === 'menu-hw') menuDraft[el.dataset.hw] = el.checked;
    renderMenu();
    return;
  }
  if (!ctx || !el.dataset.action) return;
  switch (el.dataset.action) {
    case 'starter': {
      const v = el.value ? +el.value : null;
      if (v) ctx.gs.starters[el.dataset.group] = v; else delete ctx.gs.starters[el.dataset.group];
      save(); rebuildPlanner(); rerenderInPlace(); break;
    }
    case 'progress':
      ctx.gs.progress = el.value === '' ? null : +el.value;
      ctx.gs.gates = {}; // re-derive moves and items from the new badge count
      if (ctx.gs.progress == null) ctx.gs.onlyNow = false;
      save(); rerenderInPlace(); break;
    case 'only-now': ctx.gs.onlyNow = el.checked; save(); keepFocus(renderTab); break;
    case 'gate': {
      const auto = ((ctx.data.game.gates || {})[el.dataset.gate] ?? 0) <= ctx.gs.progress;
      if (el.checked === auto) delete ctx.gs.gates[el.dataset.gate]; else ctx.gs.gates[el.dataset.gate] = el.checked;
      save(); rerenderInPlace(); break;
    }
    case 'hide': state.hide = el.checked; save(); renderAll(); break;
    case 'box-forms': ctx.gs.boxForms = el.checked; save(); keepFocus(() => { renderTab(); renderDetail(); }); break;
    case 'box-start': ctx.gs.boxStart = +el.value; save(); keepFocus(() => { renderTab(); renderDetail(); }); break;
    case 'box-gaps': ctx.ui.boxGaps = el.checked; keepFocus(renderTab); break;
    case 'dex-filter': ctx.ui.dexFilter = el.value; $('grid').innerHTML = Dex.grid(ctx); break;
    case 'area-sort': state.areaSort = el.value; save(); $('alist').innerHTML = Areas.list(ctx); break;
    case 'sync-file': {
      const file = el.files && el.files[0];
      if (!file) break;
      const text = await file.text();
      const m = text.match(/LD1\.[a-z0-9]+\.[A-Za-z0-9_-]+/);
      if (m) { $('sync-paste').value = m[0]; ctx.ui.pasteDraft = m[0]; setSyncMsg(''); } else setSyncMsg(t('sync.bad'));
      break;
    }
    default: break;
  }
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (!ctx) return;
  if (el.dataset.action === 'dex-search') { ctx.ui.dexQuery = el.value; $('grid').innerHTML = Dex.grid(ctx); }
  if (el.dataset.action === 'area-search') { ctx.ui.areaQuery = el.value; $('alist').innerHTML = Areas.list(ctx); }
  if (el.id === 'sync-paste') ctx.ui.pasteDraft = el.value;
});

document.addEventListener('toggle', (ev) => {
  const d = ev.target;
  if (!ctx || !(d instanceof HTMLDetailsElement)) return;
  if (d.id === 'now') { state.nowOpen = d.open; save(); return; }
  if (d.id === 'setup') { ctx.ui.setupOpen = d.open; return; }
  if (d.id === 'boxopts') { ctx.ui.boxOptsOpen = d.open; return; }
  if (!d.matches('details.ar')) return;
  const id = +d.dataset.area;
  if (d.open) {
    ctx.openAreas.add(id);
    if (!d.querySelector('.tablewrap')) d.insertAdjacentHTML('beforeend', Areas.areaTableHTML(ctx, id));
  } else ctx.openAreas.delete(id);
}, true);

const ARROWS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end' };
document.addEventListener('keydown', (ev) => {
  trapTab(ev);
  if (!ctx) return;
  if (ev.key === 'Escape') {
    const top = topDialog();
    if (top === $('games')) { if (menuDraft && !menuDraft.first) closeMenu(); return; }
    if (top === $('sync')) { closeSync(); return; }
    if (top === $('prefs')) { closePrefs(); return; }
    if (route.about) { closeAbout(); return; }
    if (ctx.current != null) closeDetail();
    return;
  }
  const target = ev.target;
  // tabs: arrow keys move between them (automatic activation)
  if (target.getAttribute && target.getAttribute('role') === 'tab' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
    ev.preventDefault();
    const i = ctx.tabs.indexOf(state.tab), n = ctx.tabs.length;
    const j = ev.key === 'Home' ? 0 : ev.key === 'End' ? n - 1 : (i + (ev.key === 'ArrowRight' ? 1 : -1) + n) % n;
    selectTab(ctx.tabs[j], { focus: true });
    return;
  }
  // PC box: arrows move between slots, Page Up / Page Down change box
  if (target.classList && target.classList.contains('slot')) {
    if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      ev.preventDefault();
      boxGo(Boxes.neighbor(ctx, ev.key === 'PageDown' ? 1 : -1), { focus: true });
      return;
    }
    const step = ARROWS[ev.key];
    if (step == null) return;
    ev.preventDefault();
    const grid = target.parentElement;
    const slots = [...grid.querySelectorAll('button.slot')];
    const cols = +grid.style.getPropertyValue('--cols') || 6;
    let i = slots.indexOf(target);
    i = step === 'home' ? 0 : step === 'end' ? slots.length - 1 : step === 'up' ? i - cols : step === 'down' ? i + cols : i + step;
    if (i < 0 || i >= slots.length) return;
    for (const s of slots) s.tabIndex = -1;
    slots[i].tabIndex = 0;
    slots[i].focus();
    ctx.ui.slotIdx = i;
  }
});

// swipe a PC box left or right to change box
let swipe = null;
document.addEventListener('touchstart', (ev) => {
  swipe = ev.target.closest && ev.target.closest('.pcbox-grid') && ev.touches.length === 1 ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (ev) => {
  if (!swipe || !ctx) return;
  const dx = ev.changedTouches[0].clientX - swipe.x, dy = ev.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) boxGo(Boxes.neighbor(ctx, dx < 0 ? 1 : -1));
}, { passive: true });

// refresh "Catch right now" every minute
setInterval(() => {
  if (!ctx) return;
  ctx.now = new Date();
  if (state.tab === 'plan') {
    const el = $('now');
    if (el && !el.contains(document.activeElement)) el.outerHTML = Plan.nowSection(ctx);
  }
}, 60000);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (ctx) renderAll();
});

// ------------------------------------------------------------------------ boot
async function boot() {
  try {
    index = await loadIndex();
  } catch {
    $('tabs-body').innerHTML = `<div class="empty error">${esc(t('load.error', { game: 'Pokémon' }))}</div>`;
    return;
  }
  avail = await loadAvailability();
  const hash = location.hash.startsWith('#import=') ? decodeURIComponent(location.hash.slice(8)) : null;
  const peek = hash ? peekProgress(hash) : null;
  await switchGame(peek && index.games.some((g) => g.id === peek.game) ? peek.game : state.game);
  // on About (shown by switchGame's render), the first-run setup waits until the planner is shown
  if (!route.about && !state.setupDone && !peek) openMenu(true);
  if (peek && ctx) {
    ctx.ui.pasteDraft = hash;
    openSync(null);
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
  }
  if (!EMBEDDED && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
boot();
