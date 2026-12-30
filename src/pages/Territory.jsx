import { useEffect, useRef, useState, useMemo } from 'react'
import L from 'leaflet'
import 'leaflet.markercluster'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import {
  Search,
  Phone,
  Mail,
  Navigation,
  ChevronRight,
  ArrowLeft,
  ExternalLink,
  LocateFixed,
} from 'lucide-react'
import {
  stages,
  share,
  due,
  inactive,
  currentDay,
  distance,
} from '../lib/partnerships.mjs'
import './territory.css'

const colors = ['#54ecd6', '#f6be66', '#ff7eaf', '#91a6c4']
const legends = {
  Priority: ['First calls', 'Next calls', 'Qualify', 'Reserve'],
  Ownership: ['50% or more', '30–49%', 'Under 30%', 'Unknown'],
  Units: ['400+', '200–399', 'Under 200', ''],
  Pipeline: ['Active / booked', 'In contact', 'Follow-up due', 'Other'],
}
const fmt = (n) => Number(n).toLocaleString('en-US'),
  pct = (x) => (x == null ? 'Unknown' : (100 * x).toFixed(1) + '%')
function group(x, l) {
  if (l === 'Units') return x.num >= 400 ? 0 : x.num >= 200 ? 1 : 2
  if (l === 'Ownership')
    return !x.total ? 3 : share(x) >= 0.5 ? 0 : share(x) >= 0.3 ? 1 : 2
  if (l === 'Pipeline')
    return due(x)
      ? 2
      : ['Active', 'Pilot booked'].includes(x.stage)
        ? 0
        : ['Contacted', 'Interested', 'Board review'].includes(x.stage)
          ? 1
          : 3
  return legends.Priority.indexOf(x.wave)
}
const dot = (x, l) => colors[group(x, l)]
const address = (x) => x.ad + ', ' + x.city + ', FL ' + x.zip
const link = (x) => '/partnerships?site=' + encodeURIComponent(x.key)
const dateLabel = (d) =>
  new Date(d + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
function GeoMap({ list, layer, selected, pick }) {
  const canvas = useRef(null),
    ref = useRef(null),
    [failed, fail] = useState(false)
  useEffect(() => {
    const m = L.map(canvas.current, {
      scrollWheelZoom: true,
      maxZoom: 19,
      minZoom: 7,
      zoomSnap: 0.25,
    }).setView([25.93, -80.14], 10)
    ref.current = m
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    })
      .on('tileerror', () => fail(true))
      .addTo(m)
    const resize = new ResizeObserver(() => m.invalidateSize())
    resize.observe(canvas.current)
    return () => {
      resize.disconnect()
      m.remove()
      ref.current = null
    }
  }, [])
  useEffect(() => {
    const map = ref.current
    const cluster = L.markerClusterGroup({
      maxClusterRadius: 32,
      showCoverageOnHover: false,
      animate: false,
      iconCreateFunction: (c) => {
        const parts = [0, 0, 0, 0]
        c.getAllChildMarkers().forEach((m) => parts[m.options.category]++)
        let start = 0
        const gradient = parts
          .map((n, i) => {
            const from = start
            start += (100 * n) / c.getChildCount()
            return colors[i] + ' ' + from + '% ' + start + '%'
          })
          .join(',')
        return L.divIcon({
          className: 'tp-cluster',
          iconSize: [38, 38],
          html:
            '<div style="background:conic-gradient(' +
            gradient +
            ')"><b>' +
            c.getChildCount() +
            '</b></div>',
        })
      },
    }).addTo(map)
    for (const x of list) {
      if (selected?.key === x.key) continue
      const icon = L.divIcon({
        className: 'tp-pin',
        iconSize: [24, 24],
        html:
          '<div style="background:' +
          dot(x, layer) +
          '">' +
          (x.rank || '') +
          '</div>',
      })
      const marker = L.marker(x.loc, {
        icon,
        title: x.n,
        alt: x.n,
        category: group(x, layer),
      })
      const label = document.createElement('span')
      label.textContent = x.n + ' · ' + fmt(x.num) + ' units · ' + x.stage
      marker
        .bindTooltip(label, { direction: 'top', offset: [0, -11] })
        .on('click', () => pick(x))
      cluster.addLayer(marker)
    }
    const pin =
      selected &&
      L.marker(selected.loc, {
        zIndexOffset: 1500,
        icon: L.divIcon({
          className: 'tp-selected',
          iconSize: [30, 30],
          html: '<div>✓</div>',
        }),
        title: selected.n,
      }).addTo(map)
    if (selected) map.setView(selected.loc, 16, { animate: false })
    else if (list.length)
      map.fitBounds(
        list.map((x) => x.loc),
        { padding: [42, 42], maxZoom: 16, animate: false },
      )
    return () => {
      cluster.remove()
      if (pin) pin.remove()
    }
  }, [list, layer, selected, pick])
  return (
    <div className="tp-map">
      <div
        ref={canvas}
        className="tp-canvas"
        aria-label="Condominium locations"
      />
      <button
        className="tp-fit"
        onClick={() => {
          if (list.length)
            ref.current.fitBounds(
              list.map((x) => x.loc),
              { padding: [45, 45], maxZoom: 16 },
            )
        }}
      >
        <LocateFixed size={15} /> Fit results
      </button>
      {failed && (
        <span className="tp-warn">
          Some streets could not load. Use the list or Directions.
        </span>
      )}
      <div className="tp-key">
        {legends[layer].map(
          (t, i) =>
            t && (
              <span key={t}>
                <i style={{ background: colors[i] }} />
                {t}
              </span>
            ),
        )}
      </div>
    </div>
  )
}
const defaultFilters = {
  q: '',
  scope: 'Coastal',
  city: '',
  hood: '',
  firm: '',
  stage: '',
  min: '',
  owners: false,
  inbox: false,
  follow: false,
}
export default function Territory({ rows, save, external = '' }) {
  const [filters, filter] = useState(() =>
      location.search.includes('site=')
        ? { ...defaultFilters, scope: '' }
        : defaultFilters,
    ),
    [layer, setLayer] = useState('Priority'),
    [sort, order] = useState('Priority')
  const [id, setId] = useState(() =>
    new URLSearchParams(location.search).get('site'),
  )
  const [dirty, mark] = useState(false),
    [busy, lock] = useState(false)
  const [day, setDay] = useState(() => currentDay())
  const selected = rows.find((x) => x.key === id)
  const panel = useRef(null)
  useEffect(() => {
    const t = setInterval(() => setDay(currentDay()), 60000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!dirty) return
    const leave = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty])
  const pick = useMemo(
    () => (x) => {
      if (busy || x?.key === id) return
      if (dirty && !confirm('Discard unsaved changes?')) return
      mark(false)
      setId(x?.key || null)
      if (!external)
        history.replaceState(history.state, '', x ? link(x) : '/partnerships')
      if (panel.current) {
        panel.current.scrollTop = 0
        if (window.innerWidth <= 780)
          requestAnimationFrame(() =>
            panel.current?.scrollIntoView({ block: 'start' }),
          )
      }
    },
    [id, dirty, busy, external],
  )
  const set = (key, value) =>
    filter((prev) => ({
      ...prev,
      [key]: value,
      ...(key === 'city' &&
      value &&
      !rows.some((x) => x.city === value && x.wave !== 'Reserve')
        ? { scope: '' }
        : {}),
      ...(key === 'city' ? { hood: '' } : {}),
    }))
  const select = (k, title, opts) => (
    <select
      aria-label={title}
      value={filters[k]}
      onChange={(e) => set(k, e.target.value)}
    >
      <option value="">{title}</option>
      {opts.map((t) => (
        <option key={t}>{t}</option>
      ))}
    </select>
  )
  const options = (k, items = rows) =>
    [...new Set(items.map((x) => x[k]))].sort()
  const list = useMemo(() => {
    const f = filters
    return rows
      .filter(
        (x) =>
          (!f.scope ||
            (f.scope === 'Coastal'
              ? x.wave !== 'Reserve'
              : x.wave === f.scope)) &&
          (!f.city || x.city === f.city) &&
          (!f.hood || x.hood === f.hood) &&
          (!f.firm || x.m === f.firm) &&
          (!f.stage || x.stage === f.stage) &&
          (!f.min || x.num >= Number(f.min)) &&
          (!f.owners || share(x) > 0.5) &&
          (!f.inbox || x.email) &&
          (!f.follow || due(x, day)) &&
          [
            x.n,
            x.city,
            x.hood,
            x.m,
            x.company,
            x.ad,
            x.person,
            x.zip,
            x.phone,
            x.email,
          ]
            .join(' ')
            .toLowerCase()
            .includes(f.q.trim().toLowerCase()),
      )
      .sort((a, b) =>
        sort === 'Units'
          ? b.num - a.num
          : sort === 'Ownership'
            ? (share(b) ?? -1) - (share(a) ?? -1)
            : sort === 'Closest'
              ? a.mi - b.mi
              : sort === 'Follow-up'
                ? (a.next || 'z').localeCompare(b.next || 'z')
                : group(a, 'Priority') - group(b, 'Priority') || a.id - b.id,
      )
  }, [filters, rows, sort, day])
  const overdue = rows.filter((x) => due(x, day)).length
  return (
    <section className="tp">
      <header>
        <div>
          <small>MIAMI KNIFE GUY &nbsp; / &nbsp; COMMERCIAL</small>
          <h1>Partnership map</h1>
        </div>
        <div className="tp-metrics">
          <span>
            <b>{list.length}</b>properties
          </span>
          <span>
            <b>{fmt(list.reduce((n, x) => n + x.num, 0))}</b>units
          </span>
          <button
            disabled={!!selected}
            onClick={() => {
              filter({ ...defaultFilters, scope: '', follow: true })
              order('Follow-up')
              setLayer('Pipeline')
            }}
          >
            <b>{overdue}</b>due across all
          </button>
        </div>
      </header>
      {!selected && (
        <div className="tp-controls">
          <label className="tp-search">
            <Search size={16} />
            <input
              aria-label="Search properties"
              placeholder="Name, address, manager or ZIP"
              value={filters.q}
              onChange={(e) => set('q', e.target.value)}
            />
          </label>
          {select('scope', 'All properties', [
            'Coastal',
            'First calls',
            'Next calls',
            'Qualify',
            'Reserve',
          ])}
          {select('city', 'All cities', options('city'))}
          {select(
            'hood',
            'Neighborhood',
            options(
              'hood',
              rows.filter((x) => !filters.city || x.city === filters.city),
            ),
          )}
          {select('firm', 'Management', options('m'))}
          {select('stage', 'All stages', stages)}
          <input
            type="number"
            aria-label="Minimum units"
            min="0"
            placeholder="Min units"
            value={filters.min}
            onChange={(e) => set('min', e.target.value)}
          />
          {[
            ['owners', 'Majority homesteaded'],
            ['inbox', 'Has email'],
            ['follow', 'Due now'],
          ].map(([k, v]) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={filters[k]}
                onChange={() => set(k, !filters[k])}
              />
              {v}
            </label>
          ))}
          <button
            onClick={() => {
              filter({ ...defaultFilters, scope: '' })
              order('Priority')
              setLayer('Priority')
            }}
          >
            Show all {rows.length}
          </button>
        </div>
      )}
      <div className="tp-layers">
        <strong>Color by</strong>
        {Object.keys(legends).map((t) => (
          <button
            key={t}
            aria-pressed={layer === t}
            onClick={() => setLayer(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className={'tp-body' + (selected ? ' tp-open' : '')}>
        <GeoMap list={list} selected={selected} pick={pick} layer={layer} />
        <aside ref={panel}>
          {selected ? (
            <Profile
              key={selected.key}
              x={selected}
              rows={rows}
              pick={pick}
              mark={mark}
              save={save}
              external={external}
              lock={lock}
              busy={busy}
            />
          ) : (
            <>
              <div className="tp-head">
                <strong>{list.length} results</strong>
                <select
                  aria-label="Sort results"
                  value={sort}
                  onChange={(e) => order(e.target.value)}
                >
                  {[
                    'Priority',
                    'Units',
                    'Ownership',
                    'Closest',
                    'Follow-up',
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
              {id && !selected && (
                <p>Property unavailable. Choose a result below.</p>
              )}
              {!list.length && (
                <p>
                  No matching properties. Try another neighborhood or show all.
                </p>
              )}
              {list.map((x) => (
                <button key={x.key} className="tp-row" onClick={() => pick(x)}>
                  <i style={{ background: dot(x, layer) }} />
                  <span>
                    <b>{x.n}</b>
                    <span>
                      {x.city} · {x.hood}
                    </span>
                    <span>
                      {fmt(x.num)} units{' '}
                      {x.total ? ' · ' + pct(share(x)) + ' homesteaded' : ''}
                    </span>
                    <em>
                      {x.rank ? '#' + x.rank + ' / ' : ''}
                      {x.stage}
                      {x.next && !inactive(x.stage)
                        ? ' · ' +
                          (due(x, day) ? 'Due ' : '') +
                          dateLabel(x.next)
                        : ''}
                    </em>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </>
          )}
        </aside>
      </div>
      <footer>
        Numbers on rings show property counts. Select a ring to zoom. Single
        numbered pins show call priority. Distances are straight-line estimates
        from Ojus. Homestead claims are a proxy for primary residence. Verify
        contacts and access before visiting.
      </footer>
    </section>
  )
}
function Profile({ x, rows, pick, save, mark, external, busy, lock }) {
  const [form, edit] = useState(() => ({ ...x })),
    [entry, log] = useState(''),
    [info, say] = useState(''),
    [tab, show] = useState('Overview')
  const [message, setMessage] = useState('Intro')
  const nearby = rows
    .filter((y) => y.key !== x.key && distance(y, x) < 3 && !inactive(y.stage))
    .sort((a, b) => distance(a, x) - distance(b, x))
    .slice(0, 4)
  function set(k, v) {
    edit((old) => ({ ...old, [k]: v }))
    mark(true)
    say('Unsaved changes')
  }
  function field(k, label, type = 'text', opts = []) {
    const val = form[k] ?? ''
    const props = {
      value: val,
      onChange: (e) => set(k, e.target.value),
      disabled: busy,
    }
    return (
      <label>
        {label}
        {type === 'select' ? (
          <select {...props}>
            {opts.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        ) : type === 'area' ? (
          <textarea rows={3} maxLength={4000} {...props} />
        ) : (
          <input
            type={type}
            {...props}
            min={type === 'number' ? 0 : undefined}
            max={k === 'rate' ? 100 : undefined}
            step={type === 'number' ? 'any' : undefined}
          />
        )}
      </label>
    )
  }
  async function submit(e) {
    e.preventDefault()
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      say('Check the contact email.')
      return
    }
    if (
      ['orders', 'interested', 'occupied', 'returned', 'checkin'].some(
        (k) => form[k] && (!Number.isInteger(+form[k]) || +form[k] < 0),
      ) ||
      ['gross', 'cost'].some((k) => +form[k] < 0)
    ) {
      say('Use nonnegative amounts and whole counts.')
      return
    }
    const body = Object.fromEntries(keys.map((k) => [k, form[k] ?? '']))
    if (Number(body.rate) > 100 || Number(body.rate) < 0) {
      say('Enter a fee between 0 and 100%.')
      return
    }
    if (body.pickup && body.returnAt && body.returnAt < body.pickup) {
      say('Return must follow pickup.')
      return
    }
    lock(true)
    say('Saving…')
    try {
      await save(x, body, entry)
      mark(false)
      say('Saved to Commercial Accounts')
      log('')
    } catch (err) {
      say(err.message || 'Unable to save. Please retry.')
    } finally {
      lock(false)
    }
  }
  const blocked = inactive(form.stage)
  const subject = 'Knife sharpening for ' + x.n + ' residents'
  const script =
    message === 'Intro'
      ? 'Hi ' +
        (form.greeting || 'there') +
        ',\n\nI’m Sean with Miami Knife Guy. I’m organizing a knife pickup and return in ' +
        x.city +
        '. Would ' +
        x.n +
        ' be interested in a service day for residents who cook?\n\nI personally assess each knife, sharpen off-site and confirm any repair costs before starting. Residents can book and pay me directly.\n\n' +
        (x.ask ||
          'Who would review a short resident interest poll and a lobby notice?')
      : message === 'Follow-up'
        ? 'Hi ' +
          (form.greeting || 'there') +
          ',\n\nWould it help to see a sample notice for ' +
          x.n +
          '? I can manage collection myself or work with your team on sealed desk intake if approved. Is there a good time to discuss a pilot?'
        : 'Hi, this is Sean with Miami Knife Guy. Who coordinates optional services for residents at ' +
          x.n +
          '? I’d like to test a knife sharpening day. Which channel reaches the most home cooks, and how many households signed up for your last paid service?'
  const body =
    script +
    (message === 'Phone'
      ? ''
      : '\n\nSean Maffit\nMiami Knife Guy · 305-909-5773\nwww.miamiknifeguy.com\n[Add business postal address]\nCommercial offer. Reply unsubscribe to stop future emails.')
  const keys = [
    'person',
    'greeting',
    'company',
    'phone',
    'email',
    'stage',
    'next',
    'action',
    'notes',
    'channel',
    'occupied',
    'interested',
    'orders',
    'pickup',
    'returnAt',
    'handoff',
    'access',
    'approval',
    'checkin',
    'returned',
    'gross',
    'rate',
    'cost',
    'settled',
    'code',
  ]
  return (
    <div className="tp-detail">
      <button className="tp-back" onClick={() => pick(null)}>
        <ArrowLeft size={15} /> Results
      </button>
      <small>
        {x.wave} {x.rank ? ' / ' + x.rank : ''} &nbsp; · &nbsp; {x.mi} mi
      </small>
      <h2>{x.n}</h2>
      <p>{address(x)}</p>
      <div className="tp-actions">
        {!blocked && form.phone && (
          <a href={'tel:' + form.phone.replace(/[^0-9+]/g, '')}>
            <Phone size={15} />
            Call
          </a>
        )}
        {!blocked && form.email && (
          <a
            href={
              'mailto:' +
              encodeURIComponent(form.email).replace('%40', '@') +
              '?subject=' +
              encodeURIComponent(subject)
            }
          >
            <Mail size={15} />
            Email
          </a>
        )}
        <a
          href={
            'https://www.google.com/maps/dir/?api=1&destination=' +
            encodeURIComponent(x.loc.join(','))
          }
          target="_blank"
          rel="noreferrer"
        >
          <Navigation size={15} />
          Directions
        </a>
        {external && (
          <a href={external + link(x)} target="_blank" rel="noreferrer">
            Open in Growth Engine <ExternalLink size={14} />
          </a>
        )}
      </div>
      {blocked && <p className="tp-note">Outreach paused — {form.stage}</p>}
      <div className="tp-tabs">
        {(save
          ? ['Overview', 'Outreach', 'Pilot', 'History']
          : ['Overview', 'Outreach']
        ).map((v) => (
          <button key={v} aria-pressed={tab === v} onClick={() => show(v)}>
            {v}
          </button>
        ))}
      </div>
      {tab === 'Overview' && (
        <>
          <div className="tp-data">
            <span>
              <b>{fmt(x.num)}</b>units
            </span>
            <span>
              <b>{pct(share(x))}</b>homesteaded
            </span>
            <span>
              <b>{x.px ? '$' + fmt(x.px) : '—'}</b>sale / ft²
            </span>
          </div>
          <h3>Management</h3>
          <p>
            {form.company || x.m} · {form.person}
            <br />
            {form.phone}
            <br />
            {form.email || 'Ask for a business inbox'}
          </p>
          {x.signal && <p>{x.signal}</p>}
          <p className="tp-note">{x.note}</p>
          {x.next && (
            <p>
              Next · {dateLabel(x.next)} {x.action}
            </p>
          )}
          <h3>Local context</h3>
          <p>
            {x.total
              ? fmt(x.h) +
                ' claims on ' +
                fmt(x.total) +
                ' residential records. Counts can differ from published units.'
              : 'Building ownership unavailable.'}{' '}
            ZIP {x.zip} median age {x.age}, household income ${fmt(x.income)}.
            Area estimates only, ACS 2020–24.
          </p>
          <p>{x.geo}. Check the building entrance.</p>
          <div className="tp-actions">
            {x.urls.map(
              (u, i) =>
                u && (
                  <a key={i} href={u} target="_blank" rel="noreferrer">
                    {['Office', 'Units', 'Ownership', 'More'][i]} ↗
                  </a>
                ),
            )}
          </div>
          {nearby.length > 0 && <h3>Nearby properties</h3>}
          {nearby.map((y) => (
            <button key={y.key} className="tp-near" onClick={() => pick(y)}>
              {y.n} · {distance(x, y).toFixed(2)} mi
            </button>
          ))}
        </>
      )}
      {tab === 'Outreach' && !blocked && (
        <details open={!save}>
          <summary>Personalized scripts</summary>
          <select
            aria-label="Script"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          >
            <option>Intro</option>
            <option>Follow-up</option>
            <option>Phone</option>
          </select>
          <textarea
            readOnly
            aria-label="Draft"
            value={body}
            rows={7}
            onFocus={(e) => e.target.select()}
          />
          <p>
            Review the recipient and insert your postal address. Select the
            draft to copy. No automatic sends.
          </p>
        </details>
      )}
      {tab === 'History' && (
        <>
          {!x.activity?.length && <p>No activity recorded yet.</p>}
          {x.activity?.map((a, i) => (
            <div key={i}>
              <h3>
                {new Date(a.at).toLocaleString('en-US', {
                  timeZone: 'America/New_York',
                })}{' '}
                · {a.stage}
              </h3>
              <p>{a.entry}</p>
            </div>
          ))}
        </>
      )}
      {save && (
        <form noValidate onSubmit={submit}>
          <div hidden={tab !== 'Outreach'}>
            {field('stage', 'Stage', 'select', stages)}
            {field('person', 'Contact and role')}
            {field('greeting', 'Verified first name for drafts')}
            {field('company', 'Confirmed management company')}
            {field('phone', 'Office phone', 'tel')}
            {field('email', 'Business email', 'email')}
            {field('channel', 'Resident channel and notice deadline')}
            {!blocked && (
              <>
                {field('next', 'Next contact date', 'date')}
                {field('action', 'Next action')}
              </>
            )}
            {field('notes', 'Account notes', 'area')}
          </div>
          <div hidden={tab !== 'Pilot'}>
            <h3>Resident response</h3>
            <div className="tp-grid">
              {field('occupied', 'Full-time homes', 'number')}
              {field('interested', 'Poll yes', 'number')}
              {field('orders', 'Paid orders', 'number')}
              {field('code', 'Event code')}
            </div>
            {field('approval', 'Approvals, fee terms and insurance', 'area')}
            {field('handoff', 'Collection method', 'select', [
              '',
              'Sean present',
              'Approved sealed desk intake',
            ])}
            {field(
              'access',
              'Gate, sign, storage and return instructions',
              'area',
            )}
            {field('pickup', 'Pickup, local time', 'datetime-local')}
            {field('returnAt', 'Return, local time', 'datetime-local')}
            <div className="tp-grid">
              {field('checkin', 'Packages received', 'number')}
              {field('returned', 'Packages returned', 'number')}
            </div>
            <p className="tp-note">
              {Number(form.checkin || 0) - Number(form.returned || 0) < 0
                ? 'Check package counts'
                : Number(form.checkin || 0) -
                  Number(form.returned || 0) +
                  ' packages outstanding'}
            </p>
            <div className="tp-grid">
              {field('gross', 'Collected sales $', 'number')}
              {field('rate', 'Approved fee %', 'number')}
              {field('cost', 'Direct costs $', 'number')}
              {field('settled', 'Settlement date', 'date')}
            </div>
            <p>
              {form.gross && form.rate
                ? 'Partner fee $' +
                  ((form.gross * form.rate) / 100).toFixed(2) +
                  (form.cost
                    ? ' · After costs $' +
                      (form.gross * (1 - form.rate / 100) - form.cost).toFixed(
                        2,
                      )
                    : '')
                : 'Enter sales and agreed rate to calculate.'}
            </p>
          </div>
          {(tab === 'Pilot' || tab === 'Outreach') && (
            <>
              <label>
                Log a call, visit or handoff
                <textarea
                  disabled={busy}
                  value={entry}
                  maxLength={2000}
                  onChange={(e) => {
                    log(e.target.value)
                    mark(true)
                    say('Unsaved changes')
                  }}
                  placeholder="Outcome and next step. Keep resident details in their individual records."
                />
              </label>
              <button disabled={busy} className="tp-save">
                {busy ? 'Saving…' : 'Save account'}
              </button>
            </>
          )}
          <p role="status">{info}</p>
        </form>
      )}
    </div>
  )
}
