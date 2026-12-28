const $ = (s) => document.querySelector(s);

// Each cell is a list of lines; textContent keeps user input from being read as HTML.
function cell(...lines) {
  const td = document.createElement('td');
  for (const line of lines.filter(Boolean)) {
    const div = document.createElement('div');
    div.append(line);
    td.append(div);
  }
  return td;
}

function visible() {
  const date = $('#date').value;
  return store.all()
    .filter((b) => !date || b.collection_date === date)
    .sort((a, b) => a.collection_date.localeCompare(b.collection_date) || b.slot.localeCompare(a.slot));
}

// Quote every cell and stop spreadsheet programs treating user text as a formula.
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^\+[\d ()-]+$/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

function exportCsv() {
  const cols = ['reference', 'created_at', 'status', 'paid', 'name', 'email', 'phone', 'university', 'address', 'items',
    'other_description', 'collection_date', 'slot', 'return_date', 'return_address', 'months', 'total_gbp'];
  const rows = visible().map((b) => ({ ...b, paid: b.paid ? 'yes (simulated)' : 'no', total_gbp: (b.total_pence / 100).toFixed(2) }));
  const csv = [cols, ...rows.map((b) => cols.map((c) => b[c]))].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' })), download: 'bookings.csv',
  });
  link.click();
  URL.revokeObjectURL(link.href);
}

function load() {
  const bookings = visible();
  $('#message').textContent = `${bookings.length} booking(s)`;
  $('#rows').replaceChildren(...bookings.map((b) => {
    const select = document.createElement('select');
    select.ariaLabel = `Status for ${b.reference}`;
    select.append(...store.statuses.map((s) => new Option(s, s, false, s === b.status)));
    select.onchange = () => {
      store.update(b.reference, { status: select.value });
      $('#message').textContent = `${b.reference} is now "${select.value}".`;
    };
    const tr = document.createElement('tr');
    tr.append(
      cell(b.reference, b.paid ? 'Paid (simulated)' : 'Not paid'),
      cell(select),
      cell(b.collection_date, b.slot, b.address),
      cell(b.return_date, b.return_address),
      cell(b.name, b.email, b.phone, b.university),
      cell(b.items, b.other_description),
      cell(`£${(b.total_pence / 100).toFixed(2)}`, `${b.months} month(s)`),
    );
    return tr;
  }));
}

$('#export').onclick = exportCsv;
$('#date').onchange = load;
$('#clear').onclick = () => { $('#date').value = ''; load(); };
load();
