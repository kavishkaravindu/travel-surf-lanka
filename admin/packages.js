// Fixed package management: list, publish/unpublish, and the full editor with itinerary, options and departures.
import { api, esc, can, money, fmtDate, imgUrl, toast, fields, readFields, setView, confirmBox, pageHead, table, loading, go, $, $$, upload, clearErrors } from './core.js';

const statusBadge = s => s === 'published' ? '<span class="badge ok">Published</span>' : '<span class="badge off">Draft</span>';

export async function packages() {
  loading();
  const rows = await api('packages'), w = can('catalogue', 'write');
  setView(`${pageHead('Fixed packages', 'Ready-made tours customers can book. Only published packages are visible on the booking site.', w ? '<a class="btn" href="#/packages/new">New package</a>' : '')}
    ${table([
      { h: '', r: r => r.cover_image ? `<img class="thumb" src="${esc(imgUrl(r.cover_image))}" alt="" loading="lazy">` : '<span class="thumb ph"></span>' },
      { h: 'Package', r: r => `<a href="#/packages/${r.id}"><b>${esc(r.title)}</b></a>${r.featured ? ' <span class="badge info">Featured</span>' : ''}${r.badge ? ` <span class="chip">${esc(r.badge)}</span>` : ''}<br>${r.category ? `<span class="muted fine">${esc(r.category)} · </span>` : ''}<span class="muted fine">${r.days} days / ${r.nights} nights · ${r.itinerary.length} itinerary days</span>` },
      { h: 'Adult price', n: 1, r: r => money(r.price_adult) },
      { h: 'Dates', r: r => r.date_mode === 'fixed' ? `${r.dates.filter(d => d.status === 'open').length} departures` : 'Any date' },
      { h: 'Max', n: 1, r: r => r.max_travellers }, { h: 'Bookings', n: 1, r: r => r.bookings }, { h: 'Status', r: r => statusBadge(r.status) },
      { h: '', n: 1, r: r => `<a class="btn sm ghost" href="#/packages/${r.id}">${w ? 'Edit' : 'View'}</a>${w ? ` <button type="button" class="btn sm ghost" data-act="toggle" data-id="${r.id}" data-to="${r.status === 'published' ? 'draft' : 'published'}">${r.status === 'published' ? 'Unpublish' : 'Publish'}</button> <button type="button" class="btn sm ghost" data-act="dup" data-id="${r.id}">Duplicate</button> <button type="button" class="btn sm ghost danger-t" data-act="del" data-id="${r.id}">Delete</button>` : ''}` },
    ], rows, { emptyMsg: 'No packages yet. Create the first one.' })}`, {
    toggle: async el => { await api(`packages/${el.dataset.id}/status`, { method: 'POST', body: { status: el.dataset.to } }); toast(el.dataset.to === 'published' ? 'Published.' : 'Unpublished.'); packages(); },
    dup: async el => { const r = await api(`packages/${el.dataset.id}/duplicate`, { method: 'POST' }); toast('Copy created as a draft. Review it, add dates and publish.'); go(`#/packages/${r.id}`); },
    del: async el => {
      const r = rows.find(x => x.id === Number(el.dataset.id));
      if (!await confirmBox('Delete package', `Delete "${r.title}"? ${r.bookings ? `Its ${r.bookings} booking(s) are kept but will no longer be linked to a package. ` : ''}This cannot be undone.`)) return;
      await api(`packages/${r.id}`, { method: 'DELETE' }); toast('Package deleted.'); packages();
    },
  });
}

export async function itineraries() {
  loading();
  const rows = await api('packages');
  setView(`${pageHead('Itinerary management', 'Day-by-day plans for each package. Open a package to edit its itinerary.')}
    ${table([
      { h: 'Package', r: r => `<b>${esc(r.title)}</b> ${statusBadge(r.status)}` }, { h: 'Length', r: r => `${r.days} days / ${r.nights} nights` },
      { h: 'Itinerary', r: r => r.itinerary.length ? `<ol class="mini">${r.itinerary.map(d => `<li>${esc(d.title)}${d.overnight ? ` <span class="muted">· ${esc(d.overnight)}</span>` : ''}</li>`).join('')}</ol>` : '<span class="badge warn">No days yet</span>' },
      { h: '', n: 1, r: r => `<a class="btn sm" href="#/packages/${r.id}/itinerary">${can('catalogue', 'write') ? 'Edit itinerary' : 'View itinerary'}</a>` },
    ], rows, { emptyMsg: 'No packages yet.' })}`);
}

const BASICS = [
  { k: 'title', label: 'Title', req: 1, wide: 1 }, { k: 'slug', label: 'Slug (web address)', help: 'Leave empty to create it from the title' }, { k: 'tagline', label: 'Tagline' },
  { k: 'summary', label: 'Summary', type: 'textarea', wide: 1 },
  { k: 'days', label: 'Days', type: 'number', min: 1, max: 60, req: 1 }, { k: 'nights', label: 'Nights', type: 'number', min: 0, max: 60, help: 'Empty = days minus one' },
  { k: 'category', label: 'Tour style', ph: 'e.g. Culture and heritage, Wildlife, Surf and beach, Honeymoon, Family' },
  { k: 'difficulty', label: 'Activity level', type: 'select', options: [['', 'Not shown'], ['easy', 'Easy: suits everyone'], ['moderate', 'Moderate: some walking or early starts'], ['challenging', 'Challenging: good fitness needed']] },
  { k: 'badge', label: 'Badge on the package card', ph: 'e.g. Best seller, New, Limited places' }, { k: 'sort', label: 'Sort order', type: 'number', min: 0, help: 'Lower numbers are listed first' },
  { k: 'featured', label: 'Featured: list this package before the others', type: 'check', wide: 1 },
];
const CONTENT = [
  { k: 'highlights', label: 'Highlights', type: 'lines', help: 'The main reasons to choose this tour, one per line' }, { k: 'destinations', label: 'Destinations', type: 'lines' },
  { k: 'activities', label: 'Activities and experiences', type: 'lines' }, { k: 'languages', label: 'Guide and driver languages', type: 'lines', rows: 3 },
  { k: 'start_location', label: 'Starting point', ph: 'e.g. Colombo airport (CMB)' }, { k: 'end_location', label: 'Ending point', ph: 'e.g. Galle or Colombo airport' },
  { k: 'transport_info', label: 'Transportation information', type: 'textarea' }, { k: 'accommodation_info', label: 'Accommodation information', type: 'textarea' },
  { k: 'inclusions', label: 'Inclusions', type: 'lines' }, { k: 'exclusions', label: 'Exclusions', type: 'lines' },
  { k: 'what_to_bring', label: 'What to bring', type: 'lines' }, { k: 'good_to_know', label: 'Good to know', type: 'textarea', rows: 5, help: 'Dress codes, fitness, visas, weather, anything a traveller should know before booking' },
];
const PRICES = [
  { k: 'price_adult', label: 'Adult price (selling)', type: 'money' }, { k: 'price_child', label: 'Child price (selling)', type: 'money' },
  { k: 'cost_adult', label: 'Adult supplier cost (internal)', type: 'money' }, { k: 'cost_child', label: 'Child supplier cost (internal)', type: 'money' },
  { k: 'single_supplement', label: 'Single traveller supplement (selling)', type: 'money', help: 'Added when one person books alone. 0 = none' }, { k: 'single_cost', label: 'Single supplement cost (internal)', type: 'money' },
  { k: 'child_ages', label: 'Child price applies to', ph: 'e.g. 2 to 11 years' }, { k: 'deposit_percent', label: 'Deposit to confirm (%)', type: 'number', min: 0, max: 100, help: 'Shown to customers as information. 0 = not shown' },
];
const RULES = [
  { k: 'min_travellers', label: 'Minimum travellers per booking', type: 'number', min: 1, max: 60 }, { k: 'max_travellers', label: 'Maximum travellers per booking', type: 'number', min: 1, max: 60 },
  { k: 'date_mode', label: 'Available dates', type: 'select', options: [['flexible', 'Flexible: customer picks any arrival date'], ['fixed', 'Fixed: only the departure dates listed below']] },
  { k: 'lead_days', label: 'Minimum notice (days, flexible mode)', type: 'number', min: 0, max: 365 },
];
const GUIDE_MODES = [['default', 'Follow the general guide setting'], ['optional', 'Optional: the customer can add a guide'], ['included', 'Always included: the guiding fee is added to every booking'], ['in_price', 'Guide comes with the package price (no extra fee)'], ['none', 'No guide on this package']];
const GUIDE = [
  { k: 'guide_mode', label: 'Guide on this package', type: 'select', wide: 1, options: GUIDE_MODES },
  { k: 'guide_fee', label: 'Own guiding fee (selling)', type: 'money', help: 'Empty = the general fee' }, { k: 'guide_cost', label: 'Own guide cost (internal)', type: 'money', help: 'Empty = the general cost' },
];
const UNIT_TEXT = { per_day: 'per guide per day', per_booking: 'per guide for the whole trip', per_person_per_day: 'per traveller per day' };
const POLICY = [{ k: 'cancellation_policy', label: 'Cancellation and refund policy', type: 'textarea', rows: 5, wide: 1, help: 'Shown on the package page and in the booking form' }];
const ALL = [...BASICS, ...CONTENT, ...PRICES, ...GUIDE, ...RULES, ...POLICY];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PRICED = [['per_person', 'Per person'], ['per_booking', 'Per booking'], ['per_day', 'Per day'], ['per_person_per_day', 'Per person per day']];
const KIND = { accommodation: 'Accommodation', transport: 'Transport', extra: 'Optional extra' };
const inp = (k, v, { type = 'text', ph = '', cls = '', step } = {}) => `<input data-k="${k}" type="${type}" value="${esc(v ?? '')}" placeholder="${esc(ph)}" aria-label="${esc(ph || k)}" class="${cls}"${type === 'number' ? ` step="${step || '0.01'}" min="0"` : ''}>`;
const sel = (k, v, opts, label) => `<select data-k="${k}" aria-label="${esc(label || k)}">${opts.map(([val, lab]) => `<option value="${esc(val)}"${String(v ?? '') === String(val) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
const pickImage = done => { const f = document.createElement('input'); f.type = 'file'; f.accept = '.jpg,.jpeg,.png,.webp'; f.onchange = async () => { if (!f.files[0]) return; try { done((await upload('images', f.files[0])).url); } catch (e) { toast(e.message, 'err'); } }; f.click(); };

export async function packageForm(id, section) {
  loading();
  const w = can('catalogue', 'write');
  const [dests, loaded] = await Promise.all([api('destinations'), id ? api(`packages/${id}`) : null]);
  let p = loaded || { title: '', slug: '', days: 5, nights: 4, min_travellers: 1, max_travellers: 8, lead_days: 3, date_mode: 'flexible', status: 'draft', destinations: [], activities: [], inclusions: [], exclusions: [], itinerary: [], options: [], dates: [],
    price_adult: 0, price_child: 0, cost_adult: 0, cost_child: 0, single_supplement: 0, single_cost: 0, deposit_percent: 0, sort: 0, cover_image: '', gallery: [], highlights: [], languages: [], what_to_bring: [], faqs: [], seasons: [], group_discounts: [], blackouts: [], start_weekdays: [], featured: 0, difficulty: '' };
  const destOpts = [['', 'No linked destination'], ...dests.map(d => [d.id, d.name])];

  const collect = () => {
    const f = $('#pkgForm'), read = readFields(f, ALL);
    for (const d of ALL) if ((d.type === 'number' || d.type === 'money') && !(d.k in read)) delete p[d.k]; // an emptied number falls back to the server default
    Object.assign(p, read, { cover_image: f.querySelector('[name=cover_image]').value.trim() });
    const val = (row, k) => row.querySelector(`[data-k=${k}]`)?.value ?? '', n = (row, k) => Number(val(row, k) || 0);
    p.itinerary = $$('.it-row', f).map((r, i) => ({ day_no: i + 1, title: val(r, 'title'), description: val(r, 'description'), destination_id: val(r, 'destination_id') ? Number(val(r, 'destination_id')) : null, overnight: val(r, 'overnight'), meals: val(r, 'meals'), activities: val(r, 'activities'), transfer: val(r, 'transfer'), image: val(r, 'image').trim() }));
    p.options = $$('.op-row', f).map(r => ({ id: r.dataset.id ? Number(r.dataset.id) : null, kind: val(r, 'kind'), label: val(r, 'label'), description: val(r, 'description'), price_mode: val(r, 'price_mode'), price: n(r, 'price'), cost: n(r, 'cost'), is_default: r.querySelector('[data-k=is_default]').checked ? 1 : 0 }));
    p.dates = $$('.dt-row', f).map(r => ({ id: r.dataset.id ? Number(r.dataset.id) : null, start_date: val(r, 'start_date'), capacity: n(r, 'capacity'), status: val(r, 'status'), seats_left: r.dataset.left === '' ? undefined : Number(r.dataset.left) }));
    p.seasons = $$('.se-row', f).map(r => ({ label: val(r, 'label'), from: val(r, 'from'), to: val(r, 'to'), price_adult: n(r, 'price_adult'), price_child: n(r, 'price_child'), cost_adult: n(r, 'cost_adult'), cost_child: n(r, 'cost_child') }));
    p.group_discounts = $$('.gd-row', f).map(r => ({ min_people: n(r, 'min_people'), percent: n(r, 'percent') }));
    p.blackouts = $$('.bo-row', f).map(r => ({ from: val(r, 'from'), to: val(r, 'to'), reason: val(r, 'reason') }));
    p.faqs = $$('.fq-row', f).map(r => ({ q: val(r, 'q'), a: val(r, 'a') }));
    p.start_weekdays = $$('[data-wd]', f).filter(c => c.checked).map(c => Number(c.dataset.wd));
  };
  const body = () => {
    const b = { ...p }; delete b.id; delete b.status; delete b.updated_at; delete b.price_from; delete b.guide; delete b.guide_general;
    if (!b.slug) b.slug = String(b.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (b.nights === undefined || b.nights === null) delete b.nights;
    b.dates = b.dates.map(({ seats_left, ...d }) => d);
    return b;
  };
  // Profit per person at the standard price, so a price can be checked against its cost while typing.
  const margin = () => {
    const f = $('#pkgForm'), v = k => Number(f?.querySelector(`[name=${k}]`)?.value || 0), line = (label, price, cost) => price > 0 ? `${label}: ${money(price - cost)} profit (${Math.round((price - cost) / price * 100)}% of the price)` : '';
    const out = [line('Adult', v('price_adult'), v('cost_adult')), line('Child', v('price_child'), v('cost_child'))].filter(Boolean).join(' · ');
    const el = $('#margin'); if (el) { el.textContent = out || 'Enter a selling price to see the profit per person.'; el.classList.toggle('bad', v('price_adult') > 0 && v('cost_adult') > v('price_adult')); }
  };

  const draw = () => {
    const btn = (act, label, cls = 'ghost', i) => w ? `<button type="button" class="btn sm ${cls}"${i === undefined ? '' : ` data-i="${i}"`} data-act="${act}">${label}</button>` : '';
    const del = (act, i) => btn(act, 'Remove', 'ghost danger-t', i);
    const tbl = (rows, head, empty) => rows.length ? `<div class="table-wrap"><table class="edit"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}<th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="muted">${empty}</p>`;
    const opt = (o, i) => `<tr class="op-row" data-id="${o.id || ''}"><td>${sel('kind', o.kind, Object.entries(KIND), 'Type')}</td><td>${inp('label', o.label, { ph: 'Label' })}</td><td>${inp('description', o.description, { ph: 'Description', cls: 'desc' })}</td>
      <td>${sel('price_mode', o.price_mode, PRICED, 'Priced')}</td><td>${inp('price', o.price, { type: 'number', ph: 'Price', cls: 'num' })}</td><td>${inp('cost', o.cost, { type: 'number', ph: 'Cost', cls: 'num' })}</td>
      <td class="c"><input type="checkbox" data-k="is_default" aria-label="Default"${o.is_default ? ' checked' : ''}${o.kind === 'extra' ? ' disabled title="Extras are always optional"' : ''}></td><td>${del('op-del', i)}</td></tr>`;
    setView(`${pageHead(id ? p.title || 'Package' : 'New package', `<a href="#/packages">← All packages</a> ${id ? statusBadge(p.status) : ''}${id && p.status === 'published' ? ` · <a href="/#/packages/${esc(p.slug)}" target="_blank" rel="noopener">View on the booking site</a>` : ''}`,
      w ? `${id ? `<button type="button" class="btn ghost" data-act="toggle">${p.status === 'published' ? 'Unpublish' : 'Publish'}</button>` : ''}<button type="submit" form="pkgForm" class="btn">Save package</button>` : '')}
    <nav class="jump" aria-label="Sections">${[['basics', 'Basics'], ['photos', 'Photos'], ['content', 'Content'], ['pricing', 'Pricing'], ['guide', 'Guide'], ['itinerary', 'Itinerary'], ['options', 'Options and extras'], ['availability', 'Availability'], ['policies', 'Policies and FAQ']].map(([k, l]) => `<button type="button" class="chip" data-act="jump" data-to="sec-${k}">${l}</button>`).join('')}</nav>
    <form id="pkgForm" data-form="pkg" novalidate><fieldset${w ? '' : ' disabled'}>
      <section class="card" id="sec-basics"><h2>Basics</h2><div class="grid">${fields(BASICS, p)}</div></section>

      <section class="card" id="sec-photos"><div class="card-head"><h2>Photos</h2>${btn('gal-add', 'Upload gallery photo…')}</div>
        <label class="f"><span class="fl">Cover image</span><div class="row"><input name="cover_image" value="${esc(p.cover_image || '')}" placeholder="media/catalogue/places/… or https://…">${btn('cover', 'Upload image…')}</div>
          ${p.cover_image ? `<img class="cover-prev" src="${esc(imgUrl(p.cover_image))}" alt="Cover preview">` : ''}</label>
        <p class="fl" style="margin-top:12px">Gallery (up to 12 photos, shown on the package page)</p>
        ${(p.gallery || []).length ? `<div class="gal">${p.gallery.map((g, i) => `<figure><img src="${esc(imgUrl(g))}" alt="Gallery photo ${i + 1}" loading="lazy"><figcaption>${btn('gal-up', '←', 'ghost', i)}${btn('gal-down', '→', 'ghost', i)}${del('gal-del', i)}</figcaption></figure>`).join('')}</div>` : '<p class="muted">No gallery photos yet.</p>'}
        <div class="row" style="margin-top:8px"><input id="galUrl" placeholder="Or paste an image link: media/… or https://…" aria-label="Image link">${btn('gal-link', 'Add link')}</div></section>

      <section class="card" id="sec-content"><h2>Content shown to customers</h2><div class="grid">${fields(CONTENT, p)}</div></section>

      <section class="card" id="sec-pricing"><h2>Pricing</h2><p class="muted fine">Selling prices are per person and shown to customers. Supplier costs are internal and used only for profit figures.</p>
        <div class="grid g4">${fields(PRICES, p)}</div><p class="margin" id="margin" role="status"></p>
        <div class="card-head" style="margin-top:14px"><h3>Seasonal prices</h3>${btn('se-add', 'Add season')}</div>
        <p class="muted fine">A trip that starts inside a season uses the season's prices instead of the standard ones. Seasons cannot overlap.</p>
        ${tbl((p.seasons || []).map((s, i) => `<tr class="se-row"><td>${inp('label', s.label, { ph: 'Season name' })}</td><td>${inp('from', s.from, { type: 'date', ph: 'From' })}</td><td>${inp('to', s.to, { type: 'date', ph: 'To' })}</td><td>${inp('price_adult', s.price_adult, { type: 'number', ph: 'Adult price', cls: 'num' })}</td><td>${inp('price_child', s.price_child, { type: 'number', ph: 'Child price', cls: 'num' })}</td><td>${inp('cost_adult', s.cost_adult, { type: 'number', ph: 'Adult cost', cls: 'num' })}</td><td>${inp('cost_child', s.cost_child, { type: 'number', ph: 'Child cost', cls: 'num' })}</td><td>${del('se-del', i)}</td></tr>`),
          ['Season', 'From', 'To', 'Adult price', 'Child price', 'Adult cost (internal)', 'Child cost (internal)'], 'No seasons. The standard prices apply all year.')}
        <div class="card-head" style="margin-top:14px"><h3>Group discounts</h3>${btn('gd-add', 'Add discount')}</div>
        <p class="muted fine">A percentage off the package price once a booking reaches a group size. The largest size reached applies; options and extras are not discounted.</p>
        ${tbl((p.group_discounts || []).map((g, i) => `<tr class="gd-row"><td>${inp('min_people', g.min_people, { type: 'number', ph: 'Travellers', cls: 'num', step: '1' })}</td><td>${inp('percent', g.percent, { type: 'number', ph: 'Percent', cls: 'num', step: '0.5' })}</td><td>${del('gd-del', i)}</td></tr>`), ['From this many travellers', 'Discount (%)'], 'No group discounts.')}</section>

      <section class="card" id="sec-guide"><h2>Guide and guiding fee</h2>
        <p class="muted fine">${(g => !g ? 'The general guide setting is managed under Settings → Guide service.' : !g.enabled ? 'The guide service is switched off under Settings → Guide service, so no guide is offered on any package until it is switched on.' : `General setting: ${{ optional: 'optional for the customer', included: 'always included', none: 'not offered' }[g.default_mode]}, ${money(g.fee)} ${UNIT_TEXT[g.unit]}${g.max_group ? `, one guide for every ${g.max_group} travellers` : ''}. Change it under Settings → Guide service.`)(p.guide_general)}</p>
        <div class="grid">${fields(GUIDE, { guide_mode: 'default', ...p })}</div>
        ${id ? `<p class="margin">${p.guide ? `Customers now see: ${{ optional: 'optional guide', included: 'guide always included', in_price: 'guide included in the package price' }[p.guide.mode]}${p.guide.mode === 'in_price' ? '' : `, ${money(p.guide.fee)} ${UNIT_TEXT[p.guide.unit]}`}.` : 'Customers now see: no guide on this package.'}</p>` : ''}</section>

      <section class="card" id="sec-itinerary"><div class="card-head"><h2>Day-by-day itinerary</h2><span class="actions">${btn('it-fill', 'Add days to match the length')}${btn('it-add', 'Add day')}</span></div>
        ${p.itinerary.length ? p.itinerary.map((d, i) => `<div class="row-card it-row"><div class="row-head"><b>Day ${i + 1}</b><span class="actions">${btn('it-up', '↑ Up', 'ghost', i)}${btn('it-down', '↓ Down', 'ghost', i)}${btn('it-copy', 'Duplicate', 'ghost', i)}${del('it-del', i)}</span></div>
          <div class="grid">${inp('title', d.title, { ph: 'Day title', cls: 'wide' })}<textarea data-k="description" rows="3" class="wide" placeholder="What happens on this day" aria-label="Description">${esc(d.description || '')}</textarea>
          ${sel('destination_id', d.destination_id, destOpts, 'Linked destination')}${inp('overnight', d.overnight, { ph: 'Overnight in' })}${inp('meals', d.meals, { ph: 'Meals (e.g. B, D)' })}
          ${inp('activities', d.activities, { ph: 'Activities this day (e.g. Safari, temple visit)' })}${inp('transfer', d.transfer, { ph: 'Travel time (e.g. 3 hours by road)' })}
          <div class="row">${inp('image', d.image, { ph: 'Day photo: media/… or https://…' })}${btn('it-img', 'Upload…', 'ghost', i)}</div></div>
          ${d.image ? `<img class="cover-prev" src="${esc(imgUrl(d.image))}" alt="Day ${i + 1} photo" loading="lazy">` : ''}</div>`).join('') : '<p class="muted">No days yet. A package needs at least one itinerary day before it can be published.</p>'}</section>

      <section class="card" id="sec-options"><div class="card-head"><h2>Options and extras</h2><span class="actions">${btn('op-add-a', 'Add accommodation option')}${btn('op-add-t', 'Add transport option')}${btn('op-add-x', 'Add optional extra')}</span></div>
        <p class="muted fine">Customers choose one accommodation and one transport option; mark one of each as the default. Optional extras (a surf lesson, a cooking class, an airport pickup) can be ticked freely. Prices are added to the package price; an extra priced 0 is quoted by your team.</p>
        ${tbl(p.options.map(opt), ['Type', 'Label', 'Description', 'Priced', 'Price', 'Cost (internal)', 'Default'], 'No options. Without options the package is sold at its base price only.')}</section>

      <section class="card" id="sec-availability"><h2>Availability and booking rules</h2><div class="grid">${fields(RULES, p)}</div>
        <p class="fl" style="margin-top:12px">Starting days of the week (flexible mode)</p>
        <div class="wd">${WEEKDAYS.map((d, i) => `<label class="inline"><input type="checkbox" data-wd="${i}"${(p.start_weekdays || []).includes(i) ? ' checked' : ''}> ${d}</label>`).join('')}</div>
        <p class="muted fine">Tick the days a trip may start on. Leave all empty to allow any day.</p>
        <div class="card-head" style="margin-top:14px"><h3>Closed periods (flexible mode)</h3>${btn('bo-add', 'Add closed period')}</div>
        <p class="muted fine">Customers cannot book a trip that touches these dates. The reason is internal.</p>
        ${tbl((p.blackouts || []).map((x, i) => `<tr class="bo-row"><td>${inp('from', x.from, { type: 'date', ph: 'From' })}</td><td>${inp('to', x.to, { type: 'date', ph: 'To' })}</td><td>${inp('reason', x.reason, { ph: 'Reason (internal)', cls: 'desc' })}</td><td>${del('bo-del', i)}</td></tr>`), ['From', 'To', 'Reason (internal)'], 'No closed periods.')}
        <div class="card-head" style="margin-top:14px"><h3>Departure dates (fixed mode)</h3>${btn('dt-add', 'Add departure')}</div>
        <p class="muted fine">Seats are held only by bookings that are confirmed or paid. A request cannot exceed the seats left.</p>
        ${tbl(p.dates.map((d, i) => `<tr class="dt-row" data-id="${d.id || ''}" data-left="${d.seats_left ?? ''}"><td>${inp('start_date', d.start_date, { type: 'date', ph: 'Start date' })}</td><td>${inp('capacity', d.capacity, { type: 'number', ph: 'Capacity', cls: 'num', step: '1' })}</td>
          <td>${sel('status', d.status || 'open', [['open', 'Open'], ['closed', 'Closed']], 'Status')}</td><td>${d.seats_left ?? '<span class="muted">new</span>'}${d.start_date ? ` <span class="muted fine">${esc(fmtDate(d.start_date))}</span>` : ''}</td><td>${del('dt-del', i)}</td></tr>`), ['Start date', 'Capacity', 'Status', 'Seats left'], 'No departure dates.')}</section>

      <section class="card" id="sec-policies"><h2>Policies and questions</h2><div class="grid">${fields(POLICY, p)}</div>
        <div class="card-head" style="margin-top:14px"><h3>Frequently asked questions</h3>${btn('fq-add', 'Add question')}</div>
        ${(p.faqs || []).length ? p.faqs.map((q, i) => `<div class="row-card fq-row"><div class="row-head"><b>Question ${i + 1}</b><span class="actions">${btn('fq-up', '↑ Up', 'ghost', i)}${btn('fq-down', '↓ Down', 'ghost', i)}${del('fq-del', i)}</span></div>
          <div class="grid one">${inp('q', q.q, { ph: 'Question' })}<textarea data-k="a" rows="2" placeholder="Answer" aria-label="Answer">${esc(q.a || '')}</textarea></div></div>`).join('') : '<p class="muted">No questions yet.</p>'}</section>
      ${w ? '<div class="actions end"><a class="btn ghost" href="#/packages">Cancel</a><button type="submit" class="btn">Save package</button></div>' : ''}
    </fieldset></form>`, H);
    $('#pkgForm').addEventListener('input', e => { if (/^(price|cost)_(adult|child)$/.test(e.target.name)) margin(); });
    margin();
  };
  const mutate = fn => () => { collect(); const y = scrollY; fn(); draw(); scrollTo(0, y); };
  const swap = (a, i, j) => { if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; };
  const at = fn => el => { collect(); const y = scrollY; fn(Number(el.dataset.i)); draw(); scrollTo(0, y); };
  const day = () => ({ title: '', description: '', destination_id: null, overnight: '', meals: '', activities: '', transfer: '', image: '' });
  const option = (kind, price_mode) => ({ kind, label: '', description: '', price_mode, price: 0, cost: 0, is_default: kind !== 'extra' && !p.options.some(o => o.kind === kind) ? 1 : 0 });
  const addPhoto = url => { if ((p.gallery ||= []).length >= 12) return toast('A package can have up to 12 gallery photos.', 'err'); if (!p.gallery.includes(url)) p.gallery.push(url); };
  const H = {
    jump: el => $('#' + el.dataset.to)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    'it-add': mutate(() => p.itinerary.push(day())),
    'it-fill': mutate(() => { const want = Math.min(60, Number(p.days) || 0); if (p.itinerary.length >= want) return toast(`The itinerary already has ${p.itinerary.length} days for a ${want}-day package.`); while (p.itinerary.length < want) p.itinerary.push(day()); }),
    'it-up': at(i => swap(p.itinerary, i, i - 1)), 'it-down': at(i => swap(p.itinerary, i, i + 1)), 'it-del': at(i => p.itinerary.splice(i, 1)), 'it-copy': at(i => p.itinerary.splice(i + 1, 0, { ...p.itinerary[i] })),
    'it-img': el => pickImage(url => { collect(); const y = scrollY; p.itinerary[Number(el.dataset.i)].image = url; draw(); scrollTo(0, y); toast('Photo uploaded. Save the package to keep it.'); }),
    'op-add-a': mutate(() => p.options.push(option('accommodation', 'per_person'))), 'op-add-t': mutate(() => p.options.push(option('transport', 'per_booking'))), 'op-add-x': mutate(() => p.options.push(option('extra', 'per_person'))),
    'op-del': at(i => p.options.splice(i, 1)),
    'dt-add': mutate(() => p.dates.push({ start_date: '', capacity: 12, status: 'open' })), 'dt-del': at(i => p.dates.splice(i, 1)),
    'se-add': mutate(() => (p.seasons ||= []).push({ label: '', from: '', to: '', price_adult: p.price_adult || 0, price_child: p.price_child || 0, cost_adult: p.cost_adult || 0, cost_child: p.cost_child || 0 })), 'se-del': at(i => p.seasons.splice(i, 1)),
    'gd-add': mutate(() => (p.group_discounts ||= []).push({ min_people: '', percent: '' })), 'gd-del': at(i => p.group_discounts.splice(i, 1)),
    'bo-add': mutate(() => (p.blackouts ||= []).push({ from: '', to: '', reason: '' })), 'bo-del': at(i => p.blackouts.splice(i, 1)),
    'fq-add': mutate(() => (p.faqs ||= []).push({ q: '', a: '' })), 'fq-del': at(i => p.faqs.splice(i, 1)), 'fq-up': at(i => swap(p.faqs, i, i - 1)), 'fq-down': at(i => swap(p.faqs, i, i + 1)),
    'gal-add': () => pickImage(url => { collect(); const y = scrollY; addPhoto(url); draw(); scrollTo(0, y); toast('Photo uploaded. Save the package to keep it.'); }),
    'gal-link': () => { const url = $('#galUrl').value.trim(); if (!url) return toast('Paste an image link first.', 'err'); collect(); const y = scrollY; addPhoto(url); draw(); scrollTo(0, y); },
    'gal-del': at(i => p.gallery.splice(i, 1)), 'gal-up': at(i => swap(p.gallery, i, i - 1)), 'gal-down': at(i => swap(p.gallery, i, i + 1)),
    cover: () => pickImage(url => { collect(); p.cover_image = url; draw(); toast('Image uploaded. Save the package to keep it.'); }),
    toggle: async () => { const to = p.status === 'published' ? 'draft' : 'published'; const r = await api(`packages/${id}/status`, { method: 'POST', body: { status: to } }); collect(); p.status = r.status; draw(); toast(to === 'published' ? 'Published.' : 'Unpublished.'); },
    'submit:pkg': async form => {
      clearErrors(form); collect();
      const saved = await api(id ? `packages/${id}` : 'packages', { method: id ? 'PUT' : 'POST', body: body() });
      toast('Package saved.');
      if (!id) return go(`#/packages/${saved.id}`);
      const y = scrollY; p = saved; draw(); scrollTo(0, y);
    },
  };
  draw();
  if (section === 'itinerary') $('#sec-itinerary')?.scrollIntoView({ block: 'start' });
}
