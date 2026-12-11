// Travel guides: the guide directory with pricing, the availability calendar, guide assignment for bookings and
// guide reports. Everything is read and saved through the admin API; prices are calculated on the server.
import { api, esc, can, money, fmtDate, today, imgUrl, toast, setView, openModal, closeModal, confirmBox, pageHead, table, statusBadge, qs, $, $$, upload } from './core.js';

const TABS = [['guides', 'Guides and pricing', 'catalogue'], ['availability', 'Availability', 'catalogue'], ['assign', 'Assignment', 'bookings'], ['reports', 'Reports', 'finance']];
const LANGS = ['English', 'German', 'French', 'Spanish', 'Italian', 'Russian', 'Chinese', 'Japanese', 'Arabic', 'Hindi', 'Tamil', 'Sinhala'];
const ASSIGN = { assigned: ['Assigned', 'ok'], unassigned: ['Needs a guide', 'warn'], requested_busy: ['Requested guide not free', 'warn'], cancelled: ['Cancelled', 'off'] };
const S = { tab: 'guides', month: '', scope: 'open', from: '', to: '' };
const D = s => new Date(s + 'T00:00:00Z'), iso = d => d.toISOString().slice(0, 10);
const addD = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const monthEnd = m => iso(new Date(Date.UTC(D(m).getUTCFullYear(), D(m).getUTCMonth() + 1, 0)));
const shiftMonth = (m, n) => iso(new Date(Date.UTC(D(m).getUTCFullYear(), D(m).getUTCMonth() + n, 1)));
const active = v => v ? '<span class="badge ok">Active</span>' : '<span class="badge off">Inactive</span>';

export async function guides() {
  const wC = can('catalogue', 'write'), wB = can('bookings', 'write');
  const tabs = TABS.filter(t => can(t[2]));
  if (!tabs.some(t => t[0] === S.tab)) S.tab = tabs[0]?.[0] || 'guides';
  if (!S.month) S.month = today().slice(0, 8) + '01';
  if (!S.from) { S.from = today().slice(0, 4) + '-01-01'; S.to = today().slice(0, 4) + '-12-31'; }
  let dir = { guides: [], types: {}, methods: {}, currency: {} }, cal = null, rows = [], rep = null;
  const typeNames = g => g.types.map(t => dir.types[t] || t).join(', ');
  const priceLine = g => { const m = g.pricing.method; return g.types.map(t => `${dir.types[t]}: ${money(g.pricing[t][m])} ${dir.methods[m]}`).join('<br>'); };

  setView(`${pageHead('Travel Guides', 'Your guides, what they cost, when they are free, and which guide goes with which booking.', wC ? '<button type="button" class="btn" data-act="g-add">Add guide</button>' : '')}
    <div class="tabs" role="group" aria-label="Travel guide sections">${tabs.map(([k, l]) => `<button type="button" class="tab" data-act="g-tab" data-t="${k}">${l}</button>`).join('')}</div><div id="gBody"><div class="empty">Loading…</div></div>`, {
    'g-tab': el => { S.tab = el.dataset.t; return show(); },
    'g-add': () => form(null),
    'g-edit': el => form(dir.guides.find(g => g.id === Number(el.dataset.id))),
    'g-del': async el => {
      const g = dir.guides.find(x => x.id === Number(el.dataset.id));
      if (!await confirmBox('Delete guide', `Delete ${g.name}? This cannot be undone. A guide who is linked to bookings cannot be deleted; set the guide to inactive instead.`)) return;
      await api(`guides/${g.id}`, { method: 'DELETE' }); toast('Guide deleted.'); await show();
    },
    'g-month': el => { S.month = el.dataset.d === '0' ? today().slice(0, 8) + '01' : shiftMonth(S.month, Number(el.dataset.d)); return show(); },
    'g-day': async el => {
      if (!wC) return;
      const g = cal.guides.find(x => x.id === Number(el.dataset.g)), day = el.dataset.day, off = g.unavailable.find(u => u.from <= day && u.to >= day);
      if (el.dataset.b) { location.hash = '#/bookings/' + el.dataset.b; return; }
      if (off) {
        if (off.from !== off.to && !await confirmBox('Make available again', `${g.name} is marked unavailable from ${fmtDate(off.from)} to ${fmtDate(off.to)}${off.note ? ` (${off.note})` : ''}. Remove this whole period?`, 'Remove period')) return;
        await api(`guides/${g.id}/unavailable/${off.id}`, { method: 'DELETE' }); toast(`${g.name} is available again.`);
      } else { await api(`guides/${g.id}/unavailable`, { method: 'POST', body: { from: day, to: day, note: '' } }); toast(`${g.name} marked unavailable on ${fmtDate(day)}.`); }
      await show();
    },
    'submit:g-off': async f => {
      await api(`guides/${f.elements.guide.value}/unavailable`, { method: 'POST', body: { from: f.elements.from.value, to: f.elements.to.value || f.elements.from.value, note: f.elements.note.value } });
      toast('Unavailable dates saved.'); await show();
    },
    'g-scope': el => { S.scope = el.dataset.s; return show(); },
    'g-assign': async el => {
      const r = rows.find(x => x.id === Number(el.dataset.id)), sel = $(`#gSel${r.id}`), gid = Number(sel?.value);
      if (!gid) { toast('Choose a guide first.', 'err'); return; }
      await api(`bookings/${r.id}/guide`, { method: 'POST', body: { guide_id: gid } }); toast(`Guide assigned to ${r.reference}.`); await show();
    },
    'g-unassign': async el => {
      const r = rows.find(x => x.id === Number(el.dataset.id));
      if (!await confirmBox('Remove guide', `Remove ${r.assigned.name} from booking ${r.reference}? The guide becomes available on those dates again.`, 'Remove guide')) return;
      await api(`bookings/${r.id}/guide`, { method: 'POST', body: { guide_id: null } }); toast('Guide removed from the booking.'); await show();
    },
    'submit:g-rep': async f => { S.from = f.elements.from.value; S.to = f.elements.to.value; await show(); },
    'g-history': el => {
      const g = rep.guides.find(x => x.id === Number(el.dataset.id));
      openModal(`${g.name}: booking history`, table([
        { h: 'Booking', r: h => `<a href="#/bookings/${h.id}"><b>${esc(h.reference)}</b></a><br><span class="muted fine">${esc(h.title)}</span>` }, { h: 'Customer', r: h => esc(h.customer_name) },
        { h: 'Dates', r: h => `${fmtDate(h.start_date)}<br><span class="muted fine">to ${fmtDate(h.end_date)}</span>` }, { h: 'Status', r: h => statusBadge(h.status) },
        { h: 'Guide price', n: 1, r: h => money(h.amount) }, { h: 'Guide earns', n: 1, r: h => `${money(h.earnings)}${h.confirmed ? '' : '<br><span class="muted fine">not confirmed yet</span>'}` },
      ], g.history, { emptyMsg: 'No bookings in this period.' }), {}, { wide: true });
    },
  });

  // ----- guide form (details + pricing) -----
  function form(g) {
    const p = g?.pricing || { method: 'per_day', private: {}, group: {}, extras: [] }, known = g ? g.languages.filter(l => LANGS.includes(l)) : ['English'], other = g ? g.languages.filter(l => !LANGS.includes(l)) : [];
    const cur = dir.currency?.code ? `${esc(dir.currency.code)} (${esc(dir.currency.symbol || '')})` : 'the booking currency';
    const extraRow = (x = {}) => `<tr><td><input data-k="label" value="${esc(x.label || '')}" placeholder="e.g. Guide accommodation" maxlength="80" aria-label="Charge name"></td><td><input data-k="amount" class="num" type="number" min="0" step="0.01" value="${esc(x.amount ?? '')}" aria-label="Amount"></td><td><button type="button" class="btn sm ghost danger-t" data-act="x-del">Remove</button></td></tr>`;
    const rate = (t, m) => `<td><input class="num" type="number" min="0" step="0.01" name="${t}_${m}" value="${esc(p[t]?.[m] ?? 0)}" aria-label="${esc(dir.types[t])} ${esc(dir.methods[m])}"></td>`;
    openModal(g ? `Edit guide: ${g.name}` : 'Add guide', `<form data-form="guide" class="grid" novalidate>
        <label class="f"><span class="fl">Guide name <i>*</i></span><input name="name" value="${esc(g?.name || '')}" maxlength="120" required></label>
        <label class="f chk"><input type="checkbox" name="active"${!g || g.active ? ' checked' : ''}><span>Active (customers can choose this guide)</span></label>
        <label class="f"><span class="fl">Contact number</span><input name="phone" type="tel" value="${esc(g?.phone || '')}" maxlength="40"></label>
        <label class="f"><span class="fl">Email</span><input name="email" type="email" value="${esc(g?.email || '')}" maxlength="160"></label>
        <div class="f wide"><span class="fl">Profile photo</span><div class="gd-photo"><img id="gdPrev" src="${esc(imgUrl(g?.photo_url) || '')}" alt=""${g?.photo_url ? '' : ' hidden'}><input name="photo_url" value="${esc(g?.photo_url || '')}" placeholder="Upload a photo or paste an image address" maxlength="400"><button type="button" class="btn sm ghost" data-act="g-photo">Upload photo…</button></div></div>
        <label class="f wide"><span class="fl">Experience</span><input name="experience" value="${esc(g?.experience || '')}" maxlength="300" placeholder="e.g. 12 years, national tourist guide licence"><span class="help">Shown to customers next to the guide's name.</span></label>
        <label class="f wide"><span class="fl">Description</span><textarea name="description" rows="3" maxlength="1500" placeholder="A few lines customers read when choosing a guide">${esc(g?.description || '')}</textarea></label>
        <div class="f wide"><span class="fl">Languages spoken <i>*</i></span><div class="wd">${LANGS.map(l => `<label class="chk"><input type="checkbox" name="lang" value="${l}"${known.includes(l) ? ' checked' : ''}> ${l}</label>`).join('')}</div>
          <input name="lang_other" value="${esc(other.join(', '))}" placeholder="Other languages, separated by commas" style="margin-top:6px"></div>
        <div class="f wide"><span class="fl">Guide type <i>*</i></span><div class="wd">${Object.entries(dir.types).map(([k, l]) => `<label class="chk"><input type="checkbox" name="type" value="${k}"${!g || g.types.includes(k) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</div><span class="help">Private: for one party only. Group: shared with other travellers on a tour.</span></div>
        <div class="wide gd-sec"><h3>Pricing</h3><p class="muted fine">Prices are in ${cur}, the currency of the booking engine (change it under Settings). Only the method you choose here is charged; the other columns are kept for when you switch.</p>
          <label class="f" style="max-width:320px"><span class="fl">Pricing method that applies</span><select name="method">${Object.entries(dir.methods).map(([k, l]) => `<option value="${k}"${p.method === k ? ' selected' : ''}>Price ${esc(l)}</option>`).join('')}</select></label>
          <div class="table-wrap"><table class="edit"><thead><tr><th></th>${Object.values(dir.methods).map(l => `<th>Price ${esc(l)}</th>`).join('')}</tr></thead><tbody>
            ${Object.entries(dir.types).map(([t, l]) => `<tr><td><b>${esc(l)}</b></td>${Object.keys(dir.methods).map(m => rate(t, m)).join('')}</tr>`).join('')}</tbody></table></div>
          <p class="fl" style="margin:.8rem 0 .3rem">Optional additional charges <span class="muted" style="font-weight:400">(added once per trip)</span></p>
          <div class="table-wrap"><table class="edit"><tbody id="gdExtras">${(p.extras || []).map(extraRow).join('')}</tbody></table></div><button type="button" class="btn sm ghost" data-act="x-add" style="margin-top:6px">Add a charge</button>
          <label class="f" style="max-width:320px;margin-top:.9rem"><span class="fl">Guide's share of the price (%)</span><input name="pay_percent" type="number" min="0" max="100" step="1" value="${esc(g?.pay_percent ?? 100)}"><span class="help">Used for the earnings report only. Customers never see it.</span></label></div>
        <div class="actions end wide"><button type="button" class="btn ghost" data-act="modal-close">Cancel</button><button type="submit" class="btn">Save guide</button></div></form>`, {
      'x-add': () => $('#gdExtras').insertAdjacentHTML('beforeend', extraRow()),
      'x-del': el => el.closest('tr').remove(),
      'g-photo': () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.jpg,.jpeg,.png,.webp'; inp.onchange = async () => { if (!inp.files[0]) return; try { const r = await upload('images', inp.files[0]); const f = $('#modal form'); f.elements.photo_url.value = r.url; const im = $('#gdPrev'); im.src = imgUrl(r.url); im.hidden = false; toast('Photo uploaded.'); } catch (e) { toast(e.message, 'err'); } }; inp.click(); },
      'submit:guide': async f => {
        const v = k => f.elements[k].value.trim(), rates = t => Object.fromEntries(Object.keys(dir.methods).map(m => [m, Number(v(`${t}_${m}`)) || 0]));
        const body = { name: v('name'), active: f.elements.active.checked ? 1 : 0, phone: v('phone'), email: v('email'), photo_url: v('photo_url'), experience: v('experience'), description: v('description'),
          languages: [...$$('[name=lang]:checked', f).map(x => x.value), ...v('lang_other').split(',').map(x => x.trim()).filter(Boolean)], types: $$('[name=type]:checked', f).map(x => x.value), pay_percent: v('pay_percent') === '' ? 100 : Number(v('pay_percent')),
          pricing: { method: v('method'), private: rates('private'), group: rates('group'), extras: $$('#gdExtras tr', f).map(tr => ({ label: tr.querySelector('[data-k=label]').value.trim(), amount: Number(tr.querySelector('[data-k=amount]').value) || 0 })).filter(x => x.label) } };
        await api(g ? `guides/${g.id}` : 'guides', { method: g ? 'PUT' : 'POST', body });
        closeModal(); toast('Guide saved.'); await show();
      },
    }, { wide: true });
  }

  // ----- the four sections -----
  const sections = {
    guides: async () => {
      dir = await api('guides');
      return `${dir.guides.length ? '' : '<p class="note-box">No guides yet. Add your first guide: once a guide is active, customers booking a package can tick "Add a travel guide" and choose them.</p>'}
        ${table([
          { h: 'Guide', r: g => `<div class="gd-who">${g.photo_url ? `<img src="${esc(imgUrl(g.photo_url))}" alt="">` : '<span class="gd-ph"></span>'}<div><b>${esc(g.name)}</b><br><span class="muted fine">${esc(g.experience || '')}</span></div></div>` },
          { h: 'Contact', r: g => `${esc(g.phone || '–')}<br><span class="muted fine">${esc(g.email || '')}</span>` },
          { h: 'Languages', r: g => esc(g.languages.join(', ')) }, { h: 'Type', r: g => esc(typeNames(g)) },
          { h: 'Price', r: g => priceLine(g) + (g.pricing.extras.length ? `<br><span class="muted fine">+ ${g.pricing.extras.length} additional charge${g.pricing.extras.length === 1 ? '' : 's'}</span>` : '') },
          { h: 'Upcoming', n: 1, r: g => g.upcoming || '<span class="muted">–</span>' }, { h: 'Status', r: g => active(g.active) },
          ...(wC ? [{ h: '', n: 1, r: g => `<button type="button" class="btn sm ghost" data-act="g-edit" data-id="${g.id}">Edit</button> <button type="button" class="btn sm ghost danger-t" data-act="g-del" data-id="${g.id}">Delete</button>` }] : []),
        ], dir.guides, { emptyMsg: 'No guides yet.' })}`;
    },
    availability: async () => {
      const from = S.month, to = monthEnd(from), n = D(to).getUTCDate(), days = Array.from({ length: n }, (_, i) => addD(from, i)), t = today();
      cal = await api('guide-calendar' + qs({ from, to }));
      const cell = (g, d) => {
        const b = g.bookings.find(x => x.start_date <= d && x.end_date >= d), off = g.unavailable.find(u => u.from <= d && u.to >= d), we = [0, 6].includes(D(d).getUTCDay());
        const cls = b ? 'bk' : off ? 'off' : 'free', tip = b ? `${g.name}: ${b.reference} (${b.title}), ${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}` : off ? `${g.name}: unavailable${off.note ? ' (' + off.note + ')' : ''}. Click to make available.` : `${g.name}: free on ${fmtDate(d)}.${wC ? ' Click to mark unavailable.' : ''}`;
        return `<td class="${cls}${we ? ' we' : ''}${d === t ? ' today' : ''}"><button type="button" data-act="g-day" data-g="${g.id}" data-day="${d}"${b ? ` data-b="${b.id}"` : ''} title="${esc(tip)}" aria-label="${esc(tip)}"${!wC && !b ? ' disabled' : ''}></button></td>`;
      };
      return `<div class="toolbar"><button type="button" class="btn sm ghost" data-act="g-month" data-d="-1" aria-label="Previous month">‹</button><button type="button" class="btn sm ghost" data-act="g-month" data-d="0">This month</button><button type="button" class="btn sm ghost" data-act="g-month" data-d="1" aria-label="Next month">›</button>
          <b style="font-size:1.02rem;margin-left:.4rem">${D(from).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
          <span class="gd-key"><i class="free"></i>Free<i class="bk"></i>On a booking<i class="off"></i>Unavailable</span></div>
        ${cal.guides.length ? `<div class="table-wrap gd-cal"><table><thead><tr><th class="who">Guide</th>${days.map(d => `<th class="${d === t ? 'today' : ''}">${D(d).getUTCDate()}<small>${D(d).toLocaleDateString('en-GB', { weekday: 'narrow', timeZone: 'UTC' })}</small></th>`).join('')}</tr></thead>
          <tbody>${cal.guides.map(g => `<tr class="${g.active ? '' : 'inactive'}"><th class="who" scope="row">${esc(g.name)}${g.active ? '' : ' <span class="muted fine">(inactive)</span>'}</th>${days.map(d => cell(g, d)).join('')}</tr>`).join('')}</tbody></table></div>
          <p class="muted fine" style="margin:.5rem 0 1rem">A guide is taken off the list for a booking's dates as soon as the guide is assigned, which happens by itself when a booking with a chosen guide is confirmed. ${wC ? 'Click a free day to mark it unavailable, or an unavailable day to free it.' : ''}</p>
          ${wC ? `<section class="card"><h2>Mark a period as unavailable</h2><form class="toolbar" data-form="g-off" novalidate style="margin:.6rem 0 0"><select name="guide" aria-label="Guide">${cal.guides.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>
            <label class="inline">From <input type="date" name="from" required value="${esc(t > from && t <= to ? t : from)}"></label><label class="inline">to <input type="date" name="to"></label><input name="note" placeholder="Reason (optional)" maxlength="160" style="flex:1 1 180px;max-width:280px"><button type="submit" class="btn sm">Save</button></form></section>` : ''}` : '<div class="empty">Add a guide first to see the availability calendar.</div>'}`;
    },
    assign: async () => {
      rows = await api('guide-assignments' + qs({ scope: S.scope }));
      const need = rows.filter(r => r.state === 'unassigned' || r.state === 'requested_busy').length;
      const pick = r => {
        if (r.state === 'cancelled') return '<span class="muted">–</span>';
        const opt = f => `<option value="${f.id}">${esc(f.name)}${f.requested ? ' (customer\'s choice)' : ''}</option>`, good = r.free.filter(f => f.match), rest = r.free.filter(f => !f.match);
        return `<div class="gd-pick"><select id="gSel${r.id}" aria-label="Guide for ${esc(r.reference)}"><option value="">${r.free.length ? 'Choose a guide…' : 'No guide is free'}</option>${good.length ? `<optgroup label="Suggested: right language and type, free">${good.map(opt).join('')}</optgroup>` : ''}${rest.length ? `<optgroup label="Free, but another language or type">${rest.map(opt).join('')}</optgroup>` : ''}</select>
          <button type="button" class="btn sm" data-act="g-assign" data-id="${r.id}">${r.assigned ? 'Change' : 'Assign'}</button>${r.assigned ? `<button type="button" class="btn sm ghost danger-t" data-act="g-unassign" data-id="${r.id}">Remove</button>` : ''}</div>`;
      };
      return `<div class="toolbar"><div class="tabs" style="margin:0">${[['open', 'Current and upcoming'], ['all', 'All bookings with a guide']].map(([k, l]) => `<button type="button" class="tab${S.scope === k ? ' on' : ''}" data-act="g-scope" data-s="${k}">${l}</button>`).join('')}</div>
          <span class="muted fine">${rows.length} booking${rows.length === 1 ? '' : 's'} asked for a guide${need ? ` · <b style="color:var(--coral-d)">${need} still need${need === 1 ? 's' : ''} a guide</b>` : ''}</span></div>
        ${table([
          { h: 'Booking', r: r => `<a href="#/bookings/${r.id}"><b>${esc(r.reference)}</b></a> ${statusBadge(r.status)}<br><span class="muted fine">${esc(r.title)} · ${esc(r.customer_name)}</span>` },
          { h: 'Dates', r: r => `${fmtDate(r.start_date)}<br><span class="muted fine">to ${fmtDate(r.end_date)} · ${r.travellers} pax</span>` },
          { h: 'Guide wanted', r: r => `${esc([r.language, r.type && (dir.types[r.type] || r.type), r.guides > 1 && r.guides + ' guides', r.included && 'included with the package'].filter(Boolean).join(' · ') || 'Any guide')}<br><span class="muted fine">${r.requested ? 'Customer chose ' + esc(r.requested.name) : 'No preference'}${r.total != null ? ' · ' + money(r.total) : ''}</span>` },
          { h: 'Assigned guide', r: r => `${r.assigned ? `<b>${esc(r.assigned.name)}</b><br>` : ''}<span class="badge ${ASSIGN[r.state][1]}">${ASSIGN[r.state][0]}</span>` },
          ...(wB ? [{ h: 'Assign', r: pick }] : []),
        ], rows, { emptyMsg: S.scope === 'open' ? 'No current or upcoming booking has asked for a guide.' : 'No booking has asked for a guide yet.' })}`;
    },
    reports: async () => {
      rep = await api('guide-reports' + qs({ from: S.from, to: S.to }));
      const tile = (l, v, s = '') => `<div class="tile"><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div>`;
      return `<form class="toolbar" data-form="g-rep" novalidate><label class="inline">Trips starting from <input type="date" name="from" value="${esc(S.from)}" required></label><label class="inline">to <input type="date" name="to" value="${esc(S.to)}" required></label><button type="submit" class="btn sm">Show</button></form>
        <div class="tiles">${tile('Guide bookings', rep.bookings, `${rep.confirmed} confirmed`)}${tile('Guide revenue', money(rep.revenue), 'confirmed bookings')}${tile('Awaiting confirmation', money(rep.pending_revenue), 'not counted as revenue')}${tile('Guide earnings', money(rep.earnings), 'payable to guides')}${tile('Without a guide yet', rep.unassigned, 'bookings to assign')}</div>
        ${table([
          { h: 'Guide', r: g => `<b>${esc(g.name)}</b> ${g.active ? '' : '<span class="badge off">Inactive</span>'}` }, { h: 'Bookings', n: 1, r: g => g.bookings }, { h: 'Days guided', n: 1, r: g => g.days },
          { h: 'Revenue', n: 1, r: g => money(g.revenue) }, { h: 'Share', n: 1, r: g => g.pay_percent + '%' }, { h: 'Earnings', n: 1, r: g => `<b>${money(g.earnings)}</b>` },
          { h: 'Not confirmed yet', n: 1, r: g => g.pending ? money(g.pending) : '<span class="muted">–</span>' },
          { h: '', n: 1, r: g => `<button type="button" class="btn sm ghost" data-act="g-history" data-id="${g.id}"${g.bookings ? '' : ' disabled'}>History</button>` },
        ], rep.guides, { emptyMsg: 'No guides yet.' })}
        <p class="muted fine" style="margin-top:.5rem">Revenue is the guide price in each booking, counted once the booking is confirmed and credited to the guide who is assigned. Earnings are that revenue times the guide's share. Cancelled bookings are left out.</p>`;
    },
  };

  async function show() {
    for (const b of $$('#main .tabs > [data-act=g-tab]')) b.classList.toggle('on', b.dataset.t === S.tab);
    if (S.tab !== 'guides' && !dir.guides.length && can('catalogue')) dir = await api('guides');
    const html = await sections[S.tab]();
    if ($('#gBody')) $('#gBody').innerHTML = html;
  }
  await show();
}
