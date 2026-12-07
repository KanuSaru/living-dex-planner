// Boxes tab: your PC boxes in dex order, shown one at a time like Pokémon HOME, with a strip of every box to jump to.
import { t } from '../i18n.js';
import { esc, isLater, ledeHTML, lockFor, pad3, sprAt } from '../dom.js';
import { boxShape, boxSlots, layoutBoxes, positionOf } from '../boxes.js';

export function slotsFor(ctx) {
  return boxSlots(ctx.data, { scope: ctx.gs.scope, includeForms: ctx.gs.boxForms });
}

export function positionFor(ctx, key) {
  const shape = boxShape(ctx.data);
  return positionOf(slotsFor(ctx), key, { start: ctx.gs.boxStart, size: shape.size, cols: shape.cols });
}

function slotState(ctx, slot) {
  if (ctx.caught.has(slot.key)) return 'boxed';
  if (slot.form) {
    const st = ctx.P.formStatus(slot.form);
    if (!st) return 'none';
    if (st.ext === 'trade' && ctx.M.formSource(slot.form)) return 'xfer';
    if (st.ext) return 'ext';
    return isLater(ctx, st.st) ? 'later' : 'now';
  }
  const b = ctx.M.best(slot.sp);
  if (!b) return 'none';
  if (b.via) return 'xfer';
  if (b.o.ext) return 'ext';
  return lockFor(ctx, b) ? 'later' : 'now';
}

function slotHTML(ctx, slot, i) {
  const { T } = ctx;
  const state = slotState(ctx, slot);
  const name = slot.form ? `${T.species(slot.sp)} · ${T.formName(slot.form)}` : T.species(slot.sp);
  const label = { boxed: t('status.boxed'), now: t('filter.now'), later: t('boxes.later'), xfer: t('filter.xfer'), ext: t('filter.ext'), none: t('status.none') }[state];
  const idx = slot.form ? slot.form.spr : slot.sp - 1;
  const tap = ctx.state.boxTap === 'open' ? '' : ` aria-pressed="${state === 'boxed'}"`;
  return `<button class="slot s-${state} ${slot.form ? 'is-form' : ''}" data-action="slot" data-key="${esc(slot.key)}" data-id="${slot.sp}" tabindex="${i === ctx.ui.slotIdx ? 0 : -1}"${tap} title="#${pad3(slot.no)} ${esc(name)} · ${esc(label)}" aria-label="#${pad3(slot.no)} ${esc(name)}, ${esc(label)}">${sprAt(idx, name, 'aria-hidden="true"')}<span class="slot-no" aria-hidden="true">${slot.form ? '◆' : pad3(slot.no)}</span></button>`;
}

function legend() {
  const item = (cls, key) => `<span><i class="dot s-${cls}"></i>${t(key)}</span>`;
  return `<div class="legend">${item('boxed', 'status.boxed')}${item('now', 'filter.now')}${item('later', 'boxes.later')}${item('xfer', 'filter.xfer')}${item('ext', 'filter.ext')}${item('none', 'status.none')}</div>`;
}

// every box, and the ones the box strip and arrows step through ("Only boxes with gaps" skips full ones)
function allBoxes(ctx) {
  const shape = boxShape(ctx.data);
  return layoutBoxes(slotsFor(ctx), { start: ctx.gs.boxStart, size: shape.size });
}
const isFull = (ctx, box) => box.slots.every((s) => ctx.caught.has(s.key));
function shownBoxes(ctx) {
  const boxes = allBoxes(ctx);
  const open = ctx.ui.boxGaps ? boxes.filter((b) => !isFull(ctx, b)) : boxes;
  return open.length ? open : boxes;
}
// the box on screen: the one you last looked at, or the nearest one still shown
function currentBox(ctx) {
  const boxes = shownBoxes(ctx);
  const want = ctx.gs.boxCur ?? ctx.gs.boxStart;
  return boxes.find((b) => b.n === want) || boxes.find((b) => b.n > want) || boxes[boxes.length - 1];
}
// the next or previous box number in the strip, or null at either end
export function neighbor(ctx, dir) {
  const boxes = shownBoxes(ctx);
  const cur = currentBox(ctx).n; // by number: currentBox lays the boxes out again, so its objects are new ones
  const b = boxes[boxes.findIndex((x) => x.n === cur) + dir];
  return b ? b.n : null;
}
export function boxKeys(ctx, n) {
  const box = allBoxes(ctx).find((b) => b.n === n);
  return box ? box.slots.map((s) => s.key) : [];
}

function options(ctx) {
  const { gs } = ctx;
  const tap = ctx.state.boxTap;
  const sum = [t('boxes.box', { n: gs.boxStart }), t(tap === 'open' ? 'boxes.tap.open' : 'boxes.tap.box'), ...(gs.boxForms ? [t('boxes.forms')] : []), ...(ctx.ui.boxGaps ? [t('boxes.gaps')] : [])].join(' · ');
  return `<details class="panel boxopts" id="boxopts" ${ctx.ui.boxOptsOpen ? 'open' : ''}><summary><span class="panel-h">${t('boxes.options')}</span><span class="sum-val">${esc(sum)}</span><span class="sum-edit">${t('plan.setup.edit')}</span></summary>
    <div class="fields">
      ${ctx.data.forms.length ? `<label class="chk"><input type="checkbox" id="boxForms" data-action="box-forms" ${gs.boxForms ? 'checked' : ''}> ${t('boxes.forms')}</label>` : ''}
      <label class="field"><span>${t('boxes.start')}</span><select id="boxStart" data-action="box-start">${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}" ${gs.boxStart === n ? 'selected' : ''}>${esc(t('boxes.box', { n }))}</option>`).join('')}</select></label>
      <div class="field"><span id="tap-l">${t('boxes.tap')}</span><div class="seg" role="group" aria-labelledby="tap-l"><button data-action="box-tap" data-tap="box" aria-pressed="${tap === 'box'}">${t('boxes.tap.box')}</button><button data-action="box-tap" data-tap="open" aria-pressed="${tap === 'open'}">${t('boxes.tap.open')}</button></div></div>
      <label class="chk"><input type="checkbox" id="boxGaps" data-action="box-gaps" ${ctx.ui.boxGaps ? 'checked' : ''}> ${t('boxes.gaps')}</label>
    </div></details>`;
}

const CHEV = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

export function render(ctx) {
  const shape = boxShape(ctx.data);
  const BOX_SIZE = shape.size, BOX_COUNT = shape.count;
  const slots = slotsFor(ctx);
  const boxes = allBoxes(ctx);
  const filled = slots.filter((s) => ctx.caught.has(s.key)).length;
  const last = ctx.gs.boxStart + boxes.length - 1;
  let h = ledeHTML(t('boxes.lede.short', { size: BOX_SIZE }), t('boxes.lede', { size: BOX_SIZE, cols: shape.cols, rows: BOX_SIZE / shape.cols }));
  if (last > BOX_COUNT) h += `<p class="warn">${esc(t('boxes.tooMany', { n: last, max: BOX_COUNT }))}</p>`;
  if (!boxes.length) return h + `<div class="empty">${t('boxes.empty')}</div>`;

  const box = currentBox(ctx);
  const done = box.slots.filter((s) => ctx.caught.has(s.key)).length;
  const prev = neighbor(ctx, -1), next = neighbor(ctx, 1);
  const name = t('boxes.box', { n: box.n });
  const first = box.slots[0].no, lastNo = box.slots[box.slots.length - 1].no;
  if (ctx.ui.slotIdx >= box.slots.length) ctx.ui.slotIdx = 0;

  let grid = box.slots.map((s, i) => slotHTML(ctx, s, i)).join('');
  for (let i = box.slots.length; i < BOX_SIZE; i++) grid += '<span class="slot s-blank" aria-hidden="true"></span>';
  const full = done === box.slots.length;
  const main = `<section class="pcbox ${box.n > BOX_COUNT ? 'over' : ''}" aria-labelledby="box-title">
    <div class="boxbar">
      <button class="btn round" id="box-prev" data-action="box-go" data-box="${prev ?? ''}" ${prev == null ? 'disabled' : ''} aria-label="${esc(t('boxes.prev'))}">${CHEV('M15 5l-7 7 7 7')}</button>
      <div class="boxname"><h2 id="box-title">${esc(name)}</h2><span class="note">#${pad3(first)}–#${pad3(lastNo)} · ${full ? `<span class="st caught">${t('boxes.full')}</span>` : `${done} / ${box.slots.length}`}</span></div>
      <button class="btn round" id="box-next" data-action="box-go" data-box="${next ?? ''}" ${next == null ? 'disabled' : ''} aria-label="${esc(t('boxes.next'))}">${CHEV('M9 5l7 7-7 7')}</button>
    </div>
    <div class="pcbox-grid" role="group" aria-label="${esc(name)}" aria-describedby="box-keys" style="--cols:${shape.cols}">${grid}</div>
    <p class="sr" id="box-keys">${esc(t('boxes.keys'))}</p>
    <div class="boxacts"><span class="note">${esc(t('boxes.summary', { boxes: boxes.length, a: filled, b: slots.length }))}</span>
      <button class="btn small ghost" data-action="box-all" data-box="${box.n}" data-mode="mark" ${full ? 'disabled' : ''}>${t('boxes.markAll')}</button>
      <button class="btn small ghost" data-action="box-all" data-box="${box.n}" data-mode="clear" ${done ? '' : 'disabled'}>${t('boxes.clear')}</button></div>
  </section>`;

  const chips = shownBoxes(ctx).map((b) => {
    const d = b.slots.filter((s) => ctx.caught.has(s.key)).length;
    const pct = (100 * d) / b.slots.length;
    return `<button class="boxchip ${b.n === box.n ? 'on' : ''} ${d === b.slots.length ? 'full' : ''}" data-action="box-go" data-box="${b.n}" aria-current="${b.n === box.n}" aria-label="${esc(t('boxes.chip', { box: t('boxes.box', { n: b.n }), a: d, b: b.slots.length }))}"><b>${b.n}</b><span class="bar mini"><i style="width:${pct}%"></i></span></button>`;
  }).join('');
  const side = `<div class="boxside"><nav class="boxchips" aria-label="${esc(t('boxes.jump'))}">${chips}</nav>${legend()}${options(ctx)}</div>`;
  return h + `<div class="boxview" style="--cols:${shape.cols};--rows:${Math.ceil(BOX_SIZE / shape.cols)};--fill:${ctx.data.game.gen <= 2 ? 0.86 : 1}">${main}${side}</div>`;
}
