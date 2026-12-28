// The only place bookings are saved. Replace this with API calls when we add a database.
const store = (() => {
  const KEY = 'studentStorageDemo.bookings';
  const all = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
  };
  const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));
  const count = (date, slot) => all().filter((b) => b.collection_date === date && b.slot === slot).length;
  const slotFull = (date, slot, slots) => count(date, slot) >= slots[slot].capacity;
  return {
    statuses: ['booked', 'collected', 'in storage', 'returned'],
    all,
    add: (booking) => save([...all(), booking]),
    update: (reference, changes) => save(all().map((b) => (b.reference === reference ? { ...b, ...changes } : b))),
    slotFull,
    // [date, slot] pairs that have reached capacity.
    fullSlots: (slots) => [...new Set(all().map((b) => `${b.collection_date}|${b.slot}`))]
      .map((k) => k.split('|'))
      .filter(([date, slot]) => slots[slot] && slotFull(date, slot, slots)),
  };
})();
