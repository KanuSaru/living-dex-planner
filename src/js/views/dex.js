// Pokédex tab: searchable grid of every species in scope.
import { t } from '../i18n.js';
import { boxBtn, esc, lockFor, pad3, spr, statusChip } from '../dom.js';

export function toolbar(ctx) {
  const f = ctx.ui.dexFilter;
  const opts = ['all', 'catch', 'evolve', 'breed', ...(ctx.M.sources.length ? ['xfer'] : []), 'ext', 'none'];
  if (ctx.gs.progress != null) opts.push('now');
  // All / Missing / Boxed, with counts for the current scope
  const list = ctx.scopeList();
  const boxed = list.filter((s) => ctx.caught.has(String(s.id))).length;
  const counts = { all: list.length, missing: list.length - boxed, boxed };
  const show = ctx.ui.dexShow;
  const chips = `<div class="seg chips" role="group" aria-label="${esc(t('dex.show.label'))}">${['all', 'missing', 'boxed'].map((k) => `<button data-action="dex-show" data-show="${k}" aria-pressed="${show === k}">${t(`dex.show.${k}`)} <span class="n">${counts[k]}</span></button>`).join('')}</div>`;
  return `<div class="toolbar"><input class="search" id="q" type="search" data-action="dex-search" placeholder="${esc(t('dex.search'))}" aria-label="${esc(t('dex.search'))}" value="${esc(ctx.ui.dexQuery)}">
    ${chips}<select id="fStatus" data-action="dex-filter" aria-label="${esc(t('filter.all'))}">${opts.map((o) => `<option value="${o}" ${f === o ? 'selected' : ''}>${t(`filter.${o}`)}</option>`).join('')}</select></div>`;
}

export function grid(ctx) {
  const { P, T } = ctx;
  const q = ctx.ui.dexQuery.trim().toLowerCase();
  const num = q.replace(/^#?0*/, '');
  const f = ctx.ui.dexFilter;
  let list = ctx.scopeList();
  if (ctx.gs.scope === 'regional') list = [...list].sort((a, b) => a.rd - b.rd);
  list = list.filter((s) => {
    const boxed = ctx.caught.has(String(s.id));
    // "Boxed" is an explicit request, so it wins over Hide boxed
    if (ctx.ui.dexShow === 'boxed') { if (!boxed) return false; } else if ((ctx.state.hide || ctx.ui.dexShow === 'missing') && boxed) return false;
    if (q && !(T.species(s).toLowerCase().includes(q) || s.n.toLowerCase().includes(q) || String(s.id) === num || String(ctx.dexNo(s)) === num)) return false;
    if (f === 'todo') return !boxed;
    if (f === 'now') { const b = ctx.M.best(s.id); return !boxed && b && (b.via || !b.o.ext) && !lockFor(ctx, b); }
    if (f !== 'all' && ctx.M.status(s.id) !== f) return false;
    return true;
  });
  let h = '';
  for (const s of list) {
    const boxed = ctx.caught.has(String(s.id));
    // one button opens the details; the box toggle sits beside it, not inside it
    h += `<div class="card ${boxed ? 'is-caught' : ''}">
      <button class="card-hit" data-action="open" data-id="${s.id}" ${ctx.current === s.id ? 'aria-current="true"' : ''}><span class="no">#${pad3(ctx.dexNo(s))}</span>${spr(ctx, s.id, 'aria-hidden="true"')}<span class="nm">${esc(T.species(s))}</span>${statusChip(ctx, s)}</button>
      <span class="box">${boxBtn(ctx, s.id, `${t('detail.box')}: ${T.species(s)}`)}</span></div>`;
  }
  return h || `<div class="empty">${t('dex.empty')}</div>`;
}

export function render(ctx) {
  return toolbar(ctx) + `<div class="grid" id="grid">${grid(ctx)}</div>`;
}
