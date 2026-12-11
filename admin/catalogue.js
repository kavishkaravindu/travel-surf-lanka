// Catalogue modules built on one generic list + modal-form screen: destinations, vehicles, vehicle rates,
// activities, additional services and team accounts.
import { api, esc, can, money, fmtDate, fmtDateTime, today, imgUrl, toast, fields, readFields, setView, openModal, closeModal, confirmBox, pageHead, table, loading, $, state, upload } from './core.js';

const yes = v => v ? '<span class="badge ok">Active</span>' : '<span class="badge off">Inactive</span>';
const UNITS = [['per_booking', 'Per booking'], ['per_person', 'Per person'], ['per_day', 'Per day'], ['per_person_per_day', 'Per person per day'], ['per_room_per_night', 'Per room per night']];
const unitLabel = u => UNITS.find(x => x[0] === u)?.[1] || u;

/** cfg: { title, sub, res, area, load?: async () => ({rows, ctx}), defs: ctx => fieldDefs, cols: ctx => columns, search: [keys],
 *         noun, actions?: html, handlers?: {}, clean?: (body, row) => body, sections?: (rows, ctx) => html, note?: html } */
async function crud(cfg) {
  loading();
  let rows = [], ctx = {}, q = '';
  const w = can(cfg.area, 'write');
  const reload = async () => { if (cfg.load) ({ rows, ctx } = await cfg.load()); else rows = await api(cfg.res); };
  await reload();
  const defs = () => cfg.defs(ctx);
  const drawTable = () => {
    const list = rows.filter(r => !q || (cfg.search || []).some(k => String(r[k] ?? '').toLowerCase().includes(q)));
    const cols = [...cfg.cols(ctx), ...(w ? [{ h: '', n: 1, r: r => `<button type="button" class="btn sm ghost" data-act="edit" data-id="${r.id}">Edit</button> <button type="button" class="btn sm ghost danger-t" data-act="del" data-id="${r.id}">Delete</button>` }] : [])];
    $('#crudTable').innerHTML = `<p class="muted fine">${list.length} of ${rows.length}</p>` + table(cols, list, { emptyMsg: q ? 'No matches.' : `No ${cfg.noun}s yet.` });
  };
  const form = row => {
    openModal(row ? `Edit ${cfg.noun}` : `Add ${cfg.noun}`, `<form data-form="crud" class="grid" novalidate>${fields(defs(), row || {})}<div class="actions end wide"><button type="button" class="btn ghost" data-act="modal-close">Cancel</button><button type="submit" class="btn">Save</button></div></form>`, {
      'submit:crud': async f => {
        let body = readFields(f, defs());
        if (cfg.clean) body = cfg.clean(body, row);
        await api(row ? `${cfg.res}/${row.id}` : cfg.res, { method: row ? 'PUT' : 'POST', body });
        closeModal(); toast('Saved.'); await reload(); drawTable();
      },
      'pick-image': async el => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.jpg,.jpeg,.png,.webp'; inp.onchange = async () => { if (!inp.files[0]) return; try { const r = await upload('images', inp.files[0]); el.closest('form').querySelector('[name=image_url]').value = r.url; toast('Image uploaded.'); } catch (e) { toast(e.message, 'err'); } }; inp.click(); },
    }, { wide: defs().length > 6 });
    if (defs().some(d => d.k === 'image_url') && w) $('#modal [name=image_url]').closest('.f').insertAdjacentHTML('beforeend', '<button type="button" class="btn sm ghost" data-act="pick-image" style="margin-top:6px">Upload image…</button>');
  };
  setView(`${pageHead(cfg.title, cfg.sub || '', `${cfg.actions && w ? cfg.actions : ''}${w ? `<button type="button" class="btn" data-act="add">Add ${esc(cfg.noun)}</button>` : ''}`)}
    ${cfg.note || ''}${cfg.search ? `<div class="toolbar"><input type="search" data-on="search" placeholder="Search…" aria-label="Search"></div>` : ''}<div id="crudTable"></div>`, {
    add: () => form(null),
    edit: el => form(rows.find(r => r.id === Number(el.dataset.id))),
    del: async el => {
      const r = rows.find(x => x.id === Number(el.dataset.id));
      if (!await confirmBox(`Delete ${cfg.noun}`, `Delete "${r.name || r.label || r.email || r.code}"? This cannot be undone.`)) return;
      await api(`${cfg.res}/${r.id}`, { method: 'DELETE' }); toast('Deleted.'); await reload(); drawTable();
    },
    'input:search': el => { q = el.value.trim().toLowerCase(); drawTable(); },
    ...(cfg.handlers ? cfg.handlers({ reload: async () => { await reload(); drawTable(); } }) : {}),
  });
  drawTable();
}

export const destinations = () => crud({
  title: 'Destinations', noun: 'destination', res: 'destinations', area: 'catalogue', search: ['name', 'slug', 'region', 'district', 'category'],
  sub: 'The library customers search when they build a custom tour. Entries from the website catalogue can be edited here without changing the website.',
  actions: '<button type="button" class="btn ghost" data-act="sync">Sync from website catalogue</button>',
  handlers: ({ reload }) => ({ sync: async el => { el.disabled = true; try { const r = await api('destinations-sync', { method: 'POST', body: {} }); toast(`Catalogue has ${r.found} destinations; ${r.added} new added.`); await reload(); } finally { el.disabled = false; } } }),
  defs: () => [
    { k: 'name', label: 'Name', req: 1 }, { k: 'slug', label: 'Slug', req: 1, help: 'Short unique id, e.g. yala' },
    { k: 'category', label: 'Category' }, { k: 'region', label: 'Region' }, { k: 'province', label: 'Province' }, { k: 'district', label: 'District' },
    { k: 'lat', label: 'Latitude', type: 'coord' }, { k: 'lon', label: 'Longitude', type: 'coord' },
    { k: 'summary', label: 'Summary', type: 'textarea', wide: 1 }, { k: 'image_url', label: 'Image URL', wide: 1 },
    { k: 'activities', label: 'Activities', type: 'lines' }, { k: 'typical_duration', label: 'Typical visit length' }, { k: 'best_time', label: 'Best time to visit' },
    { k: 'sort', label: 'Sort order', type: 'number', min: 0 }, { k: 'active', label: 'Active (shown to customers)', type: 'check', def: 1 },
  ],
  cols: () => [
    { h: '', r: r => r.image_url ? `<img class="thumb" src="${esc(imgUrl(r.image_url))}" alt="" loading="lazy">` : '<span class="thumb ph"></span>' },
    { h: 'Name', r: r => `<b>${esc(r.name)}</b><br><span class="muted fine">${esc(r.slug)}</span>` }, { h: 'Category', r: r => esc(r.category) },
    { h: 'Region', r: r => esc(r.region) }, { h: 'Source', r: r => esc(r.source) }, { h: 'Status', r: r => yes(r.active) },
  ],
});

export const vehicles = () => crud({
  title: 'Vehicles', noun: 'vehicle', res: 'vehicles', area: 'catalogue',
  sub: 'Vehicle categories offered for daily hire and custom tours. Daily prices are managed under <a href="#/vehicle-rates">Vehicle rates</a>.',
  note: '<div class="callout">A vehicle is only shown to customers when it is active <b>and</b> has an active daily rate that applies today.</div>',
  load: async () => { const [rows, rates] = await Promise.all([api('vehicles'), api('vehicle-rates')]); return { rows, ctx: { rates } }; },
  defs: () => [
    { k: 'name', label: 'Name', req: 1 }, { k: 'code', label: 'Code', req: 1, help: 'Short unique id, e.g. sedan' }, { k: 'models', label: 'Models', wide: 1, ph: 'Toyota Axio' },
    { k: 'capacity_min', label: 'Passengers from', type: 'number', min: 1, max: 60, def: 1 }, { k: 'capacity_max', label: 'Passengers up to', type: 'number', min: 1, max: 60, req: 1 },
    { k: 'description', label: 'Description', type: 'textarea', wide: 1 }, { k: 'image_url', label: 'Image URL', wide: 1 },
    { k: 'sort', label: 'Sort order', type: 'number', min: 0 }, { k: 'active', label: 'Active', type: 'check', def: 1 },
  ],
  cols: ctx => [
    { h: 'Vehicle', r: r => `<b>${esc(r.name)}</b><br><span class="muted fine">${esc(r.models)}</span>` },
    { h: 'Passengers', r: r => r.capacity_min === r.capacity_max ? r.capacity_max : `${r.capacity_min}–${r.capacity_max}` },
    { h: 'Daily rate today', n: 1, r: r => { const t = today(), a = ctx.rates.filter(x => x.vehicle_id === r.id && x.active && (!x.valid_from || x.valid_from <= t) && (!x.valid_to || x.valid_to >= t)).sort((x, y) => (y.valid_from ? 1 : 0) - (x.valid_from ? 1 : 0) || String(y.valid_from || '').localeCompare(String(x.valid_from || '')) || y.id - x.id)[0]; return a ? money(a.daily_rate) : '<span class="badge warn">No active rate: hidden from customers</span>'; } },
    { h: 'Status', r: r => yes(r.active) },
  ],
});

export const vehicleRates = () => crud({
  title: 'Vehicle rates', noun: 'rate', res: 'vehicle-rates', area: 'catalogue',
  sub: 'Daily selling price and supplier cost per vehicle. A rate with dates overrides the open-ended rate for those days; hires are priced day by day.',
  note: '<div class="callout">Supplier cost is internal. Customers only ever see the daily rate.</div>',
  load: async () => { const [rows, vehicles] = await Promise.all([api('vehicle-rates'), api('vehicles')]); return { rows, ctx: { vehicles } }; },
  defs: ctx => [
    { k: 'vehicle_id', label: 'Vehicle', type: 'select', num: 1, options: ctx.vehicles.map(v => [v.id, v.name]), req: 1 }, { k: 'label', label: 'Label', req: 1, def: 'Standard rate' },
    { k: 'daily_rate', label: 'Daily rate (selling)', type: 'money', req: 1 }, { k: 'daily_cost', label: 'Daily supplier cost (internal)', type: 'money', def: 0 },
    { k: 'valid_from', label: 'Valid from', type: 'date', help: 'Leave empty for an open-ended rate' }, { k: 'valid_to', label: 'Valid to', type: 'date' },
    { k: 'active', label: 'Active', type: 'check', def: 1 },
  ],
  cols: ctx => [
    { h: 'Vehicle', r: r => `<b>${esc(ctx.vehicles.find(v => v.id === r.vehicle_id)?.name || '#' + r.vehicle_id)}</b>` }, { h: 'Label', r: r => esc(r.label) },
    { h: 'Daily rate', n: 1, r: r => money(r.daily_rate) }, { h: 'Supplier cost', n: 1, r: r => `<span class="muted">${money(r.daily_cost)}</span>` },
    { h: 'Applies', r: r => r.valid_from || r.valid_to ? `${fmtDate(r.valid_from) || 'any'} to ${fmtDate(r.valid_to) || 'open'}` : 'Always (default)' }, { h: 'Status', r: r => yes(r.active) },
  ],
});

const priceCell = r => r.price > 0 ? `${money(r.price)} <span class="muted fine">${esc(unitLabel(r.unit).toLowerCase())}</span>` : '<span class="muted">Quoted separately</span>';
export async function pricing() {
  const tab = sessionStorage.getItem('tsl_pricing_tab') || 'activities';
  const tabs = `<div class="tabs"><button type="button" class="tab${tab === 'activities' ? ' on' : ''}" data-act="tab" data-tab="activities">Activities</button><button type="button" class="tab${tab === 'services' ? ' on' : ''}" data-act="tab" data-tab="services">Accommodation levels and add-ons</button></div>
    <div class="callout">A selling price of 0 means the item is shown to customers as <b>quoted separately</b> and you price it in the quotation. Supplier cost is internal only.</div>`;
  const handlers = () => ({ tab: el => { sessionStorage.setItem('tsl_pricing_tab', el.dataset.tab); pricing(); } });
  if (tab === 'activities') return crud({
    title: 'Pricing and services', noun: 'activity', res: 'activities', area: 'catalogue', note: tabs, handlers,
    defs: () => [
      { k: 'name', label: 'Name', req: 1 }, { k: 'code', label: 'Code', req: 1 }, { k: 'description', label: 'Description', type: 'textarea', wide: 1 },
      { k: 'unit', label: 'Priced', type: 'select', options: [['per_person', 'Per person'], ['per_booking', 'Per booking']] }, { k: 'price', label: 'Selling price', type: 'money', def: 0 }, { k: 'cost', label: 'Supplier cost (internal)', type: 'money', def: 0 },
      { k: 'keywords', label: 'Itinerary keywords', type: 'lines', help: 'Words that suggest this activity when a customer uploads an itinerary' },
      { k: 'sort', label: 'Sort order', type: 'number', min: 0 }, { k: 'active', label: 'Active', type: 'check', def: 1 },
    ],
    cols: () => [{ h: 'Activity', r: r => `<b>${esc(r.name)}</b><br><span class="muted fine">${esc(r.code)}</span>` }, { h: 'Selling price', n: 1, r: priceCell }, { h: 'Supplier cost', n: 1, r: r => `<span class="muted">${money(r.cost)}</span>` }, { h: 'Status', r: r => yes(r.active) }],
  });
  return crud({
    title: 'Pricing and services', noun: 'service', res: 'services', area: 'catalogue', note: tabs, handlers,
    defs: () => [
      { k: 'name', label: 'Name', req: 1 }, { k: 'code', label: 'Code', req: 1 }, { k: 'description', label: 'Description', type: 'textarea', wide: 1 },
      { k: 'category', label: 'Type', type: 'select', options: [['addon', 'Optional add-on'], ['accommodation', 'Accommodation level (custom tours)']] }, { k: 'unit', label: 'Priced', type: 'select', options: UNITS },
      { k: 'price', label: 'Selling price', type: 'money', def: 0 }, { k: 'cost', label: 'Supplier cost (internal)', type: 'money', def: 0 },
      { k: 'applies_to', label: 'Offered on', type: 'lines', def: ['package', 'custom', 'vehicle'], help: 'One per line: package, custom, vehicle' },
      { k: 'sort', label: 'Sort order', type: 'number', min: 0 }, { k: 'active', label: 'Active', type: 'check', def: 1 },
    ],
    clean: b => ({ ...b, applies_to: (b.applies_to || []).map(s => s.toLowerCase()).filter(s => ['package', 'custom', 'vehicle'].includes(s)) }),
    cols: () => [{ h: 'Service', r: r => `<b>${esc(r.name)}</b><br><span class="muted fine">${esc(r.description)}</span>` }, { h: 'Type', r: r => r.category === 'addon' ? 'Add-on' : 'Accommodation level' }, { h: 'Offered on', r: r => esc((r.applies_to || []).join(', ')) },
      { h: 'Selling price', n: 1, r: priceCell }, { h: 'Supplier cost', n: 1, r: r => `<span class="muted">${money(r.cost)}</span>` }, { h: 'Status', r: r => yes(r.active) }],
  });
}

const ROLE_HELP = 'Owner: everything. Manager: everything except team accounts. Agent: bookings, quotations and customers; catalogue and finance read-only. Viewer: read-only.';
export const team = () => crud({
  title: 'Team', noun: 'user', res: 'users', area: 'users', sub: esc(ROLE_HELP),
  defs: () => [
    { k: 'name', label: 'Name', req: 1 }, { k: 'email', label: 'Email', type: 'email', req: 1 },
    { k: 'role', label: 'Role', type: 'select', options: [['owner', 'Owner'], ['manager', 'Manager'], ['agent', 'Agent'], ['viewer', 'Viewer']], def: 'agent' },
    { k: 'password', label: 'Password', type: 'password', help: 'At least 10 characters. Leave empty to keep the current password.' },
    { k: 'active', label: 'Active (can sign in)', type: 'check', def: 1 },
  ],
  clean: b => { if (!b.password) delete b.password; return b; },
  cols: () => [{ h: 'Name', r: r => `<b>${esc(r.name)}</b>${r.id === state.me.user.id ? ' <span class="muted fine">(you)</span>' : ''}<br><span class="muted fine">${esc(r.email)}</span>` }, { h: 'Role', r: r => esc(r.role[0].toUpperCase() + r.role.slice(1)) }, { h: 'Last sign-in', r: r => fmtDateTime(r.last_login_at) || '<span class="muted">Never</span>' }, { h: 'Status', r: r => yes(r.active) }],
});
