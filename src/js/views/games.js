// "My games" menu: the game your living dex lives in, the other games you own, and your consoles.
import { getLang, t } from '../i18n.js';
import { esc } from '../dom.js';

const nameOf = (g) => g.name[getLang()] || g.name.en;
// the systems each generation plays on, for grouping the "games you own" list
const CONSOLES = [
  { key: 'gb', gens: [1, 2] },
  { key: 'gba', gens: [3] },
  { key: 'ds', gens: [4, 5] },
];

// draft: { main, owned: Set, trade, gba, bank, vc, first, step }
// three steps, one at a time: main game, other games, consoles
export function render(index, draft) {
  const games = index.games.filter((g) => g.main);
  const card = (g, type) => {
    const isMain = g.id === draft.main;
    const checked = type === 'radio' ? isMain : draft.owned.has(g.id) || isMain;
    const disabled = type === 'checkbox' && isMain;
    return `<label class="gcard ${checked ? 'on' : ''} ${disabled ? 'is-main' : ''} ${g.home ? 'home' : ''}">
      <input type="${type}" name="${type === 'radio' ? 'menu-main' : 'menu-own'}" value="${g.id}" data-action="${type === 'radio' ? 'menu-main' : 'menu-own'}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} ${type === 'radio' && isMain ? 'data-autofocus' : ''}>
      <span class="gcard-short">${esc(g.short)}</span><span class="gcard-name">${esc(nameOf(g))}</span>${disabled ? `<small>${t('menu.isMain')}</small>` : ''}</label>`;
  };
  const gens = [...new Set(games.filter((g) => !g.home).map((g) => g.gen))];
  const mainHome = games.filter((g) => g.home);
  // each row is a named group, so a screen reader says "Gen 4" before the games in it
  const row = (key, label, list) => `<div class="gen-row"><span class="gen-l" id="gen-${key}">${esc(label)}</span><div class="gcards" role="group" aria-labelledby="gen-${key}">${list.map((g) => card(g, 'radio')).join('')}</div></div>`;
  const mains = gens.map((gen) => row(gen, t('gen.long', { n: gen }), games.filter((g) => g.gen === gen))).join('')
    + (mainHome.length ? row('home', t('gen.home'), mainHome) : '');
  const owned = CONSOLES.map((c) => {
    const list = games.filter((g) => !g.home && c.gens.includes(g.gen));
    return list.length ? `<p class="note" id="con-${c.key}">${t(`menu.${c.key}`)}</p><div class="gcards" role="group" aria-labelledby="con-${c.key}">${list.map((g) => card(g, 'checkbox')).join('')}</div>` : '';
  }).join('');
  const hw = (key) => `<label class="chk"><input type="checkbox" id="hw-${key}" data-action="menu-hw" data-hw="${key}" ${draft[key] ? 'checked' : ''}> ${t(`menu.hw.${key}`)}</label>`;
  const steps = [
    () => `<p class="note">${esc(t('menu.lede'))}</p>${head('menu.main')}${mains}`,
    () => `${head('menu.own')}${owned}`,
    () => `${head('menu.hw')}<div class="menu-hw">${['trade', 'gba', 'bank', 'vc'].map(hw).join('')}</div>`,
  ];
  const step = Math.min(Math.max(draft.step || 0, 0), steps.length - 1);
  const last = step === steps.length - 1;
  // the step's heading takes the focus when the step changes, so a screen reader reads where you are
  function head(key) { return `<h3 class="menu-h" id="menu-step-h" tabindex="-1">${t(key)}</h3>`; }
  return `<div class="sheet-in wide" role="dialog" aria-modal="true" aria-labelledby="games-title">
    <div class="d-head simple"><h2 id="games-title">${t('menu.title')}</h2>${draft.first ? '' : `<button class="btn ghost" data-action="menu-close">${t('menu.cancel')}</button>`}</div>
    <p class="menu-step">${t('menu.step', { n: step + 1, total: steps.length })}</p>
    ${steps[step]()}
    <div class="row-btns end">
      ${step > 0 ? `<button class="btn back" data-action="menu-back"><span aria-hidden="true">←</span> ${t('menu.back')}</button>` : ''}
      ${last
    ? `<button class="btn primary" data-action="menu-save">${draft.first ? t('menu.start') : t('menu.save')}</button>`
    : `<button class="btn primary" data-action="menu-next">${t('menu.next')} <span aria-hidden="true">→</span></button>`}
    </div>
  </div>`;
}
