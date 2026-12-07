// Focus, dialogs and the undo toast. The views re-render with innerHTML, so these keep keyboard and
// screen-reader users in place: the focused control is found again after a render, a dialog takes focus
// and gives it back when it closes, and the page behind an open dialog is made inert.

const REGIONS = ['#games', '#sync', '#prefs', '#detail', '#tabs-body', '#nav', '#toast'];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// a selector that finds this control again after its region re-renders, or null
export function selectorFor(el) {
  if (!el || el === document.body || !el.tagName) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const attrs = Object.entries(el.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${CSS.escape(v)}"]`).join('');
  if (!attrs) return null;
  // only a value written in the markup (radio groups); a checkbox without one reports 'on', which matches nothing
  const value = el.tagName === 'INPUT' && el.getAttribute('value') ? `[value="${CSS.escape(el.getAttribute('value'))}"]` : '';
  const region = REGIONS.find((r) => el.closest(r));
  return `${region ? region + ' ' : ''}${el.tagName.toLowerCase()}${attrs}${value}`;
}

export function focusBySelector(sel, nth = 0) {
  const el = sel && (document.querySelectorAll(sel)[nth] || document.querySelector(sel));
  if (el) el.focus({ preventScroll: true });
  return !!el;
}

// run a re-render and put focus back on the same control if the render replaced it
export function keepFocus(fn) {
  const sel = selectorFor(document.activeElement);
  fn();
  if (sel && (document.activeElement === document.body || !document.activeElement)) focusBySelector(sel);
}

export const focusables = (root) => [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[inert]') && el.offsetParent !== null);

// ------------------------------------------------------------------- dialogs
const stack = []; // { el, opener: element, sel: its selector, nth: which match, modal }
let inerted = [];

function applyInert() {
  for (const el of inerted) el.inert = false;
  inerted = [];
  // the topmost modal dialog; a non-modal one (the detail panel beside the list on wide screens) leaves the page usable
  const top = stack.findLast((d) => d.modal);
  if (!top) return;
  // walk from the dialog up to <body>, making every sibling on the way inert (the toast and the scrim, which closes the dialog on a tap, stay usable)
  for (let node = top.el; node && node !== document.body; node = node.parentElement) {
    for (const sib of node.parentElement ? node.parentElement.children : []) {
      if (sib === node || sib.id === 'toast' || sib.id === 'scrim' || sib.tagName === 'SCRIPT' || sib.inert) continue;
      sib.inert = true;
      inerted.push(sib);
    }
  }
}

export const isOpen = (el) => stack.some((d) => d.el === el);
export const topDialog = () => (stack.length ? stack[stack.length - 1].el : null);

// call after the dialog's content is rendered; opener is the control that opened it
export function openDialog(el, opener, { modal = true } = {}) {
  if (!isOpen(el)) {
    const o = opener || document.activeElement;
    const sel = selectorFor(o);
    stack.push({ el, opener: o, sel, nth: sel ? Math.max(0, [...document.querySelectorAll(sel)].indexOf(o)) : 0, modal });
  }
  if (modal) applyInert();
  const first = el.querySelector('[data-autofocus]') || focusables(el)[0];
  if (first) first.focus({ preventScroll: !modal });
}

// restore: false when the dialog goes away by itself (the detail panel emptied by a game switch), so focus stays put
export function closeDialog(el, { restore = true } = {}) {
  const i = stack.findIndex((d) => d.el === el);
  if (i < 0) return;
  const [d] = stack.splice(i, 1);
  applyInert();
  if (!restore) return;
  // the opener itself if it survived, else the same control after a re-render, else the tab content
  if (d.opener?.isConnected && !d.opener.closest('[inert]')) d.opener.focus({ preventScroll: true });
  else if (!focusBySelector(d.sel, d.nth)) document.getElementById('tabs-body')?.focus({ preventScroll: true });
}

// keep Tab inside the topmost modal dialog (Shift+Tab from the first control, or from a heading before it, wraps to the last)
export function trapTab(ev) {
  const top = stack.findLast((d) => d.modal);
  if (ev.key !== 'Tab' || !top) return;
  const list = focusables(top.el);
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1];
  if (!top.el.contains(document.activeElement)) { ev.preventDefault(); first.focus(); } else if (ev.shiftKey && (document.activeElement === first || (first.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_PRECEDING))) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
}

// --------------------------------------------------------------------- toast
let timer = null;
let undoFn = null;

// a short message at the bottom (read out by screen readers), with an optional Undo button
export function toast(msg, { undo = null, undoLabel = 'Undo', ms = 6000 } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  undoFn = undo;
  clearTimeout(timer);
  el.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = msg;
  el.appendChild(text);
  if (undo) {
    const b = document.createElement('button');
    b.className = 'toast-undo';
    b.dataset.action = 'undo';
    b.textContent = undoLabel;
    el.appendChild(b);
  }
  el.classList.add('show');
  const hide = () => {
    if (el.matches(':hover') || el.contains(document.activeElement)) { timer = setTimeout(hide, 1500); return; }
    el.classList.remove('show');
    undoFn = null;
    // empty it once it has slid away, so Tab and screen readers don't find a hidden Undo
    setTimeout(() => { if (!el.classList.contains('show')) el.innerHTML = ''; }, 400);
  };
  timer = setTimeout(hide, ms);
}

export function runUndo() {
  const fn = undoFn;
  undoFn = null;
  if (fn) fn();
}
