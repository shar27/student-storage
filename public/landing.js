// Landing page only: open and close the floating form, and fill in prices from the server config.
const panelEl = document.getElementById('panel');
const setOpen = (open) => {
  panelEl.classList.toggle('open', open);
  document.body.classList.toggle('booking-open', open);
};
document.querySelectorAll('.open-booking').forEach((b) => {
  b.onclick = () => {
    setOpen(true);
    panelEl.querySelector('.step:not([hidden]) input')?.focus({ preventScroll: true });
  };
});
document.getElementById('closeBooking').onclick = () => setOpen(false);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });

fetch('/api/config').then((r) => r.json()).then((c) => {
  const gbp = (p) => `£${(p / 100).toFixed(2)}`;
  document.getElementById('prices').replaceChildren(...Object.values(c.items).map((item) => {
    const li = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = item.label;
    li.append(name, `${gbp(item.pricePerMonth)} a month`);
    return li;
  }));
  document.getElementById('priceNote').textContent = `Minimum charge ${gbp(c.minimumCharge)} per booking.`;
  document.getElementById('faqNotice').textContent = `Collection needs ${c.noticeHours} hours' notice.`;
  document.getElementById('faqMonth').textContent = `Each started ${c.daysPerMonth} days between collection and return counts as one month.`;
});
