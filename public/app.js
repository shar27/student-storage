const $ = (s) => document.querySelector(s);
const form = $('#form');
const money = (p) => `£${(p / 100).toFixed(2)}`;
const fmtDate = (s) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : '');

const state = { items: {}, collectionDate: '', slot: '', returnDate: '' };
let config, availability, collectionPicker, returnPicker, step = 1, quoteSeq = 0;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function api(url, body) {
  const res = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  return { ok: res.ok, data };
}

function payload() {
  const f = new FormData(form);
  const fields = ['name', 'email', 'phone', 'university', 'address', 'otherDescription', 'returnAddress'];
  return { ...Object.fromEntries(fields.map((k) => [k, f.get(k) || ''])), sameAddress: form.sameAddress.checked, ...state };
}

function showErrors(errors = {}) {
  document.querySelectorAll('.error').forEach((p) => { p.textContent = errors[p.dataset.for] || ''; });
  document.querySelector(`.step[data-step="${step}"] .error:not(:empty)`)?.scrollIntoView({ block: 'center' });
}

// ---------- price summary (calculated by the server) ----------

async function updateSummary() {
  const seq = ++quoteSeq;
  const { data: q } = await api('/api/quote', state);
  if (seq !== quoteSeq) return; // an older reply arrived late
  const body = $('#summaryBody');
  body.replaceChildren();
  if (!q.lines.length) return body.append(el('p', { className: 'hint', textContent: 'Your items will appear here.' }));
  for (const l of q.lines) {
    body.append(el('div', { className: 'row' }, el('span', { textContent: `${l.quantity} × ${l.label}` }),
      el('span', { textContent: q.months ? money(l.total) : `${money(l.total)} / month` })));
  }
  if (q.months) body.append(el('p', { className: 'hint', textContent: `${q.months} month(s) of storage` }));
  if (q.minimumApplied) body.append(el('p', { className: 'hint', textContent: `Minimum charge of ${money(config.minimumCharge)} applied.` }));
  body.append(el('div', { className: 'row total' }, el('span', { textContent: q.months ? 'Total' : 'Per month' }), el('span', { textContent: money(q.total) })));
  if (!q.months) body.append(el('p', { className: 'hint', textContent: `Choose both dates to see your total. Minimum charge ${money(config.minimumCharge)}.` }));
}

// ---------- items ----------

function buildItems() {
  for (const [key, item] of Object.entries(config.items)) {
    const count = el('output', { textContent: '0' });
    const change = (delta) => {
      const q = Math.min(config.maxQuantityPerItem, Math.max(0, (state.items[key] || 0) + delta));
      state.items[key] = q;
      count.textContent = q;
      if (key === 'other') $('#otherWrap').hidden = q === 0;
      updateSummary();
    };
    const button = (label, delta, aria) => el('button', { type: 'button', className: 'qty', textContent: label, ariaLabel: `${aria} ${item.label}`, onclick: () => change(delta) });
    $('#items').append(el('div', { className: 'item' },
      el('div', {}, el('strong', { textContent: item.label }), el('span', { className: 'hint', textContent: `${money(item.pricePerMonth)} per month` })),
      el('div', { className: 'stepper' }, button('−', -1, 'Remove'), count, button('+', 1, 'Add'))));
  }
}

// ---------- dates and slots ----------

const slotKeys = () => Object.keys(config.slots);
const dayFull = (date) => slotKeys().every((s) => availability.unavailable[date]?.includes(s));
const nextDay = (s) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); };

function renderSlots() {
  const wrap = $('#slots');
  wrap.querySelectorAll('label').forEach((l) => l.remove());
  for (const [key, slot] of Object.entries(config.slots)) {
    const taken = availability.unavailable[state.collectionDate]?.includes(key);
    if (taken && state.slot === key) state.slot = '';
    const input = el('input', { type: 'radio', name: 'slot', value: key, disabled: Boolean(taken), checked: state.slot === key, onchange: () => { state.slot = key; } });
    wrap.append(el('label', { className: 'inline' }, input, ` ${slot.label}${taken ? ' (unavailable)' : ''}`));
  }
}

async function refreshAvailability() {
  availability = (await api('/api/availability')).data;
  for (const [date, slot] of store.fullSlots(config.slots)) (availability.unavailable[date] ||= []).push(slot);
  collectionPicker.set('minDate', availability.today);
  collectionPicker.set('disable', [(d) => dayFull(d.toLocaleDateString('en-CA'))]);
  if (state.collectionDate && dayFull(state.collectionDate)) {
    collectionPicker.clear();
    state.collectionDate = '';
  }
  renderSlots();
}

function buildPickers() {
  const opts = { dateFormat: 'Y-m-d', altInput: true, altFormat: 'D j F Y', disableMobile: true, locale: { firstDayOfWeek: 1 } };
  collectionPicker = flatpickr('#collectionDate', {
    ...opts,
    onChange: ([d]) => {
      state.collectionDate = d ? d.toLocaleDateString('en-CA') : '';
      renderSlots();
      if (state.collectionDate) {
        returnPicker.set('minDate', nextDay(state.collectionDate));
        if (state.returnDate && state.returnDate <= state.collectionDate) { returnPicker.clear(); state.returnDate = ''; }
      }
      updateSummary();
    },
  });
  returnPicker = flatpickr('#returnDate', {
    ...opts,
    onChange: ([d]) => { state.returnDate = d ? d.toLocaleDateString('en-CA') : ''; updateSummary(); },
  });
}

// ---------- steps ----------

function goTo(n) {
  step = n;
  document.querySelectorAll('.step').forEach((s) => { s.hidden = Number(s.dataset.step) !== n; });
  document.querySelectorAll('#progress li').forEach((li, i) => li.classList.toggle('current', i + 1 === n));
  $('#back').hidden = n === 1;
  $('#next').textContent = n === 5 ? 'Confirm booking' : 'Continue';
  $('#formError').textContent = '';
  if (n === 3) refreshAvailability();
  if (n === 5) renderReview();
  window.scrollTo(0, 0);
}

function renderReview() {
  const p = payload();
  const rows = [
    ['Name', p.name], ['Email', p.email], ['Phone', p.phone], ['University', p.university], ['Collect from', p.address],
    ['Items', Object.entries(state.items).filter(([, q]) => q).map(([k, q]) => `${q} × ${config.items[k].label}`).join(', ')],
    ...(state.items.other ? [['Other items', p.otherDescription]] : []),
    ['Collection', `${fmtDate(state.collectionDate)}, ${config.slots[state.slot].label}`],
    ['Return', fmtDate(state.returnDate)],
    ['Return to', p.sameAddress ? p.address : p.returnAddress],
  ];
  $('#review').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}

async function submit(event) {
  event.preventDefault();
  $('#next').disabled = true;
  try {
    let { ok, data } = await api(step === 5 ? '/api/bookings' : `/api/validate/${step}`, payload());
    // Slot capacity is checked here because the bookings are stored in this browser.
    if (ok && step >= 3 && store.slotFull(state.collectionDate, state.slot, config.slots)) {
      ok = false;
      data = { errors: { slot: 'That slot is now full. Choose another.' } };
    }
    showErrors(data.errors);
    if (!ok) {
      // On confirm, jump back to the first screen with a problem (e.g. a slot that has just filled).
      const first = step === 5 && Object.keys(data.errors || {})[0];
      if (first) {
        const target = first === 'slot' ? 3 : Number(document.querySelector(`[data-for="${first}"]`).closest('.step').dataset.step);
        goTo(target);
        showErrors(data.errors);
      } else if (!data.errors) {
        $('#formError').textContent = 'Something went wrong. Try again.';
      }
    } else if (step < 5) {
      goTo(step + 1);
    } else {
      store.add(data);
      showDone(data);
    }
  } catch {
    $('#formError').textContent = 'Could not reach the server.';
  } finally {
    $('#next').disabled = false;
  }
}

function showDone({ reference, total_pence: total }) {
  form.hidden = true;
  $('#progress').hidden = true;
  $('#done').hidden = false;
  $('#reference').textContent = reference;
  $('#doneTotal').textContent = money(total);
  $('#pay').onclick = async () => {
    $('#pay').disabled = true;
    const { ok } = await api(`/api/bookings/${reference}/pay`, {});
    if (ok) store.update(reference, { paid: true });
    $('#pay').textContent = ok ? 'Paid (simulated)' : 'Pay now';
    $('#pay').disabled = ok;
  };
  window.scrollTo(0, 0);
}

(async function init() {
  config = (await api('/api/config')).data;
  buildItems();
  buildPickers();
  await refreshAvailability();
  form.addEventListener('submit', submit);
  form.sameAddress.addEventListener('change', () => { $('#returnWrap').hidden = form.sameAddress.checked; });
  $('#back').onclick = () => goTo(step - 1);
  goTo(1);
  updateSummary();
})();
