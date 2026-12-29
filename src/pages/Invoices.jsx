import {doc,runTransaction} from 'firebase/firestore'
import {balance,matchContact,name} from '../lib/growth.mjs'
import { addDoc, collection, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { QRCodeCanvas } from 'qrcode.react'
import { FileDown, MessageSquareText } from 'lucide-react'
import { db } from '../lib/firebase'
import PageHeader from '../components/PageHeader'
import { MKG_BRAND } from '../lib/brand'
import {
  COLLECTIONS,
  DISCOUNT_TYPES,
  INVOICE_STATUS,
  INVOICE_TYPES,
  LINE_ITEM_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUS,
} from '../lib/schema'
import {
  calculateLineItemTotal,
  calculateServiceTotals,
  emptyServiceItem,
  formatLineItemRate,
  serviceItemFromPreset,
  SERVICE_ITEM_PRESETS,
} from '../lib/serviceMath'

const TEMPLATES = {
  consumerBasic: [{ ...emptyServiceItem, qty: 10 }],
  consumerTenKnife: [
    { ...emptyServiceItem, qty: 10 },
    { description: 'Pickup and delivery within service radius', type: LINE_ITEM_TYPES.PICKUP_DELIVERY, qty: 1, unitPrice: 0 },
  ],
  commercialMonthly: [
    { ...emptyServiceItem, description: 'Monthly commercial sharpening service', qty: 10 },
    { description: 'Pickup and delivery included', type: LINE_ITEM_TYPES.PICKUP_DELIVERY, qty: 1, unitPrice: 0 },
  ],
  rush: [{ description: 'Expedited turnaround', type: LINE_ITEM_TYPES.RUSH, qty: 1, unitPrice: 25 }],
}

const DEFAULT_PAYMENT_OPTIONS = {
  [PAYMENT_METHODS.STRIPE]: { enabled: true, label: 'Stripe', value: '', instructions: 'Pay securely by card using the payment link.' },
  [PAYMENT_METHODS.CASH_APP]: { enabled: true, label: 'Cash App', value: '', instructions: 'Send payment via Cash App and include the invoice/customer name in the note.' },
  [PAYMENT_METHODS.VENMO]: { enabled: true, label: 'Venmo', value: '', instructions: 'Send payment via Venmo and include the invoice/customer name in the note.' },
  [PAYMENT_METHODS.PAYPAL]: { enabled: true, label: 'PayPal', value: '', instructions: 'Pay through PayPal using the link or handle provided.' },
  [PAYMENT_METHODS.CASH]: { enabled: true, label: 'Cash', value: 'Accepted in person', instructions: 'Cash accepted at pickup, delivery, market, or service handoff.' },
  [PAYMENT_METHODS.CRYPTO]: { enabled: false, label: 'Crypto', value: '', instructions: 'Crypto accepted by prior arrangement. Confirm network and wallet before sending.' },
}

const emptyItem = { ...emptyServiceItem }

export default function Invoices() {
  const [searchParams] = useSearchParams()
  const [invoiceType, setInvoiceType] = useState(searchParams.get('type') === INVOICE_TYPES.B2B ? INVOICE_TYPES.B2B : INVOICE_TYPES.B2C)
  const [status, setStatus] = useState(INVOICE_STATUS.DRAFT)
  const [paymentStatus, setPaymentStatus] = useState(PAYMENT_STATUS.UNPAID)
  const [customerName, setCustomerName] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [taxRate, setTaxRate] = useState(0)
  const [discountType, setDiscountType] = useState(DISCOUNT_TYPES.FLAT)
  const [discountAmount, setDiscountAmount] = useState(0)
  const [roundDown, setRoundDown] = useState(false)
  const [primaryPaymentMethod, setPrimaryPaymentMethod] = useState(PAYMENT_METHODS.STRIPE)
  const [paymentOptions, setPaymentOptions] = useState(DEFAULT_PAYMENT_OPTIONS)
  const [amountPaid, setAmountPaid] = useState(0)
  const [recurring, setRecurring] = useState(false)
  const [recurringCadence, setRecurringCadence] = useState('monthly')
  const [signatureName, setSignatureName] = useState('')
  const [items, setItems] = useState([emptyItem])
  const [saved, setSaved] = useState(false)
  const [customers,setCustomers]=useState([])
  const [chosen,choose]=useState('')
  useEffect(()=>onSnapshot(collection(db,'customers'),snap=>setCustomers(snap.docs.map(d=>({...d.data(),id:d.id})))),[])
  const [invoiceHistory, setInvoiceHistory] = useState([])
  const [invoiceSearch, setInvoiceSearch] = useState('')

  useEffect(() => {
    const q = query(collection(db, COLLECTIONS.INVOICES), orderBy('createdAt', 'desc'))
    return onSnapshot(q, snap => setInvoiceHistory(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [])

  const totals = useMemo(() => {
    const serviceTotals = calculateServiceTotals({
      items,
      discountType,
      discountValue: discountAmount,
      roundDown,
      amountPaid,
    })
    const taxable = serviceTotals.adjustedTotal
    const tax = taxable * (Number(taxRate || 0) / 100)
    const adjustedTotal = taxable + tax
    const total = roundDown ? Math.floor(adjustedTotal) : adjustedTotal
    const balanceDue = Math.max(total - Number(amountPaid || 0), 0)
    return { subtotal: serviceTotals.subtotal, discount: serviceTotals.discountAmount, taxable, tax, adjustedTotal, total, balanceDue }
  }, [items, taxRate, discountType, discountAmount, roundDown, amountPaid])

  const enabledPaymentOptions = useMemo(() => Object.entries(paymentOptions).filter(([, option]) => option.enabled), [paymentOptions])
  const qrValue = paymentOptions[primaryPaymentMethod]?.value || invoiceTextFallback()

  const invoiceText = useMemo(() => {
    const billTo = invoiceType === INVOICE_TYPES.B2B ? businessName || customerName : customerName
    const primary = paymentOptions[primaryPaymentMethod]
    const paymentLine = primary?.value ? `${primary.label}: ${primary.value}` : `${primary?.label || 'Payment'} details available on invoice.`
    return `${MKG_BRAND.businessName} invoice for ${billTo || 'customer'} — total $${totals.total.toFixed(2)}, balance due $${totals.balanceDue.toFixed(2)}. Preferred payment: ${paymentLine}`
  }, [invoiceType, businessName, customerName, totals.total, totals.balanceDue, paymentOptions, primaryPaymentMethod])

  const filteredInvoices = useMemo(() => {
    const term = invoiceSearch.toLowerCase()
    return invoiceHistory.filter(inv => [inv.invoiceNumber, inv.customerName, inv.businessName, inv.customerPhone, inv.customerEmail, inv.status, inv.paymentStatus].filter(Boolean).join(' ').toLowerCase().includes(term)).slice(0, 25)
  }, [invoiceHistory, invoiceSearch])

  function invoiceTextFallback() {
    return `${MKG_BRAND.businessName} invoice balance due: $${totals.balanceDue.toFixed(2)}`
  }

  function updateItem(index, field, value) {
    const copy = [...items]
    copy[index] = { ...copy[index], [field]: value }
    setItems(copy)
  }

  function updatePaymentOption(method, field, value) {
    setPaymentOptions(prev => ({ ...prev, [method]: { ...prev[method], [field]: value } }))
  }

  function addItem() { setItems([...items, { ...emptyItem }]) }
  function removeItem(index) { setItems(items.length === 1 ? [emptyItem] : items.filter((_, i) => i !== index)) }
  function applyTemplate(templateName) { setItems(TEMPLATES[templateName].map(item => ({ ...item }))); if (templateName === 'commercialMonthly') { setInvoiceType(INVOICE_TYPES.B2B); setRecurring(true); setRecurringCadence('monthly') } }
  function duplicateInvoice() { setStatus(INVOICE_STATUS.DRAFT); setPaymentStatus(PAYMENT_STATUS.UNPAID); setAmountPaid(0); setSaved(false) }
  function printInvoice() { window.print() }
  function chooseItemType(index, type) {
    const preset = SERVICE_ITEM_PRESETS.find(item => item.type === type)
    const copy = [...items]
    copy[index] = preset
      ? serviceItemFromPreset(type)
      : { ...copy[index], type, priceMode: 'unit', unitPrice: type === LINE_ITEM_TYPES.RUSH ? 25 : 0 }
    setItems(copy)
  }

  function loadInvoice(inv) {
    choose(inv.customerId||'')
    setInvoiceType(inv.invoiceType || INVOICE_TYPES.B2C)
    setStatus(INVOICE_STATUS.DRAFT)
    setPaymentStatus(PAYMENT_STATUS.UNPAID)
    setCustomerName(inv.customerName || '')
    setBusinessName(inv.businessName || '')
    setCustomerPhone(inv.customerPhone || '')
    setCustomerEmail(inv.customerEmail || '')
    setDueDate(inv.dueDate || '')
    setNotes(inv.notes || '')
    setTaxRate(inv.taxRate || 0)
    setDiscountType(inv.discountType || DISCOUNT_TYPES.FLAT)
    setDiscountAmount(inv.discountAmount || 0)
    setRoundDown(Boolean(inv.roundDown))
    setPrimaryPaymentMethod(inv.primaryPaymentMethod || PAYMENT_METHODS.STRIPE)
    setPaymentOptions(inv.paymentOptions || DEFAULT_PAYMENT_OPTIONS)
    setAmountPaid(0)
    setRecurring(Boolean(inv.recurring))
    setRecurringCadence(inv.recurringCadence || 'monthly')
    setSignatureName('')
    setItems(inv.items?.length ? inv.items : [emptyItem])
  }

  async function settle(inv){
    if(!window.confirm('Record receipt of $'+balance(inv).toFixed(2)+' for '+inv.invoiceNumber+'?'))return
    try{await runTransaction(db,async tx=>{
      const ref=doc(db,'invoices',inv.id), data=(await tx.get(ref)).data()
      if(!data||balance(data)!==balance(inv)||data.total!==inv.total)throw new Error('Invoice changed. Check the latest balance.')
      const patch={paymentStatus:'paid',status:'paid',amountPaid:data.total,balanceDue:0,updatedAt:serverTimestamp()}
      if(data.serviceRecordId){
        const serviceRef=doc(db,'serviceRecords',data.serviceRecordId),service=(await tx.get(serviceRef)).data()
        if(!service||service.invoiceId!==inv.id||service.total!==data.total)throw new Error('Check the linked service before settling.')
        tx.update(serviceRef,patch)
      }
      tx.update(ref,patch)
      tx.set(doc(collection(db,'customerEvents')),{customerId:data.customerId||null,eventType:'invoice_paid',metadata:{invoiceId:inv.id,received:balance(data)},createdAt:serverTimestamp()})
    })}catch(e){window.alert(e.message)}
  }
  async function saveInvoice() {
    const invoiceNumber = `${MKG_BRAND.shorthand}-${Date.now()}`
    await addDoc(collection(db, COLLECTIONS.INVOICES), {
      customerId:chosen||matchContact({customerPhone,customerEmail,businessName},customers)?.id||null,
      invoiceNumber,
      invoiceType,
      customerName,
      businessName,
      customerPhone,
      customerEmail,
      dueDate,
      notes,
      items: items.map(item => ({ ...item, lineTotal: calculateLineItemTotal(item) })),
      subtotal: totals.subtotal,
      discountType,
      discountAmount: totals.discount,
      roundDown,
      taxRate: Number(taxRate || 0),
      taxAmount: totals.tax,
      total: totals.total,
      amountPaid:paymentStatus==='paid'||status==='paid'?totals.total:Number(amountPaid||0),
      balanceDue:paymentStatus==='paid'||status==='paid'?0:totals.balanceDue,
      status:paymentStatus==='paid'&&status!=='void'?'paid':status,
      paymentStatus:status==='paid'&&paymentStatus!=='refunded'?'paid':paymentStatus,
      primaryPaymentMethod,
      paymentOptions,
      recurring,
      recurringCadence: recurring ? recurringCadence : null,
      signatureName,
      providerIntegrationStatus: 'manual_links_ready_api_pending',
      reminderStatus: 'not_scheduled',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  const smsHref = `sms:${customerPhone || ''}?&body=${encodeURIComponent(invoiceText)}`
  const emailHref = `mailto:${customerEmail || ''}?subject=${encodeURIComponent(`${MKG_BRAND.businessName} Invoice`)}&body=${encodeURIComponent(invoiceText)}`

  return (
    <div className="p-4 md:p-7 lg:p-9 max-w-[1400px] mx-auto space-y-6">
      <div className="no-print"><PageHeader eyebrow="Money" title="Invoices" description="Build, collect, resend, and reuse invoices without leaving the customer workflow." actions={<>{saved && <div role="status" className="rounded-xl border border-green-400/25 bg-green-400/10 px-3 py-2 text-sm text-green-200">Invoice saved</div>}<button onClick={printInvoice} className="btn-secondary"><FileDown size={18} /> Print or PDF</button><a href={smsHref} className="btn-primary"><MessageSquareText size={18} /> Text invoice</a></>} /></div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-4 no-print">
          <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-orange-400 font-semibold">Invoice Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Existing customer"><select className="field" value={chosen} onChange={e=>{const c=customers.find(x=>x.id===e.target.value);choose(e.target.value);if(c){setBusinessName(c.businessName||'');setInvoiceType(c.businessName?'b2b':'b2c');setCustomerName(c.contactName||name(c));setCustomerPhone(c.phone||'');setCustomerEmail(c.email||'')}}}><option value="">Match by phone or email</option>{customers.map(c=><option value={c.id} key={c.id}>{name(c)||'Unnamed'} · {c.phone}</option>)}</select></Field>
              <Field label="Invoice Type"><select value={invoiceType} onChange={e => setInvoiceType(e.target.value)} className="field"><option value="b2c">B2C</option><option value="b2b">B2B</option></select></Field>
              <Field label="Invoice Status"><select value={status} onChange={e => setStatus(e.target.value)} className="field">{Object.values(INVOICE_STATUS).map(s => <option key={s}>{s}</option>)}</select></Field>
              <Field label="Payment Status"><select value={paymentStatus} onChange={e => setPaymentStatus(e.target.value)} className="field">{Object.values(PAYMENT_STATUS).map(s => <option key={s}>{s}</option>)}</select></Field>
              <Field label="Customer Name"><input value={customerName} onChange={e => setCustomerName(e.target.value)} className="field" /></Field>
              {invoiceType === INVOICE_TYPES.B2B && <Field label="Business Name"><input value={businessName} onChange={e => setBusinessName(e.target.value)} className="field" /></Field>}
              <Field label="Phone"><input value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} className="field" /></Field>
              <Field label="Email"><input value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} className="field" /></Field>
              <Field label="Due Date"><input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className="field" /></Field>
            </div>
          </section>

          <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-orange-400 font-semibold">Templates</h2>
            <div className="grid grid-cols-2 gap-2">
              <TemplateButton label="Single Knife" onClick={() => applyTemplate('consumerBasic')} />
              <TemplateButton label="10+ Pickup" onClick={() => applyTemplate('consumerTenKnife')} />
              <TemplateButton label="Monthly B2B" onClick={() => applyTemplate('commercialMonthly')} />
              <TemplateButton label="Rush Fee" onClick={() => setItems([...items, ...TEMPLATES.rush])} />
            </div>
          </section>

          <section className="space-y-3">
            {items.map((item, i) => <div key={i} className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-2"><div className="flex justify-between items-center"><h3 className="text-zinc-300 text-sm font-medium">Line Item {i + 1}</h3><button onClick={() => removeItem(i)} className="text-red-400 text-xs">Remove</button></div><input placeholder="Description" value={item.description} onChange={e => updateItem(i, 'description', e.target.value)} className="field w-full" /><select value={item.type} onChange={e => chooseItemType(i, e.target.value)} className="field w-full">{SERVICE_ITEM_PRESETS.map(preset => <option key={preset.type} value={preset.type}>{preset.label}</option>)}<option value={LINE_ITEM_TYPES.PICKUP_DELIVERY}>Pickup / delivery</option><option value={LINE_ITEM_TYPES.RUSH}>Rush fee</option><option value={LINE_ITEM_TYPES.OTHER}>Other</option></select><div className="grid grid-cols-3 gap-2"><input type="number" placeholder="Qty" value={item.qty} onChange={e => updateItem(i, 'qty', e.target.value)} className="field" /><input type="number" placeholder="Unit Price" value={item.unitPrice} onChange={e => updateItem(i, 'unitPrice', e.target.value)} className="field" disabled={item.priceMode === 'knife_count'} /><div className="field text-right font-semibold">{`$${calculateLineItemTotal(item).toFixed(2)}`}</div></div></div>)}
          </section>

          <button onClick={addItem} className="w-full bg-zinc-800 hover:bg-zinc-700 rounded-xl py-3 text-white">+ Add Line Item</button>

          <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-orange-400 font-semibold">Totals, Terms & Signature</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Field label="Discount Type"><select value={discountType} onChange={e => setDiscountType(e.target.value)} className="field"><option value={DISCOUNT_TYPES.FLAT}>Flat dollars</option><option value={DISCOUNT_TYPES.PERCENT}>Percent</option></select></Field>
              <Field label="Discount"><input type="number" value={discountAmount} onChange={e => setDiscountAmount(e.target.value)} className="field" /></Field>
              <Field label="Tax %"><input type="number" value={taxRate} onChange={e => setTaxRate(e.target.value)} className="field" /></Field>
              <Field label="Amount Paid"><input type="number" value={amountPaid} onChange={e => setAmountPaid(e.target.value)} className="field" /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={roundDown} onChange={e => setRoundDown(e.target.checked)} />Round down total to nearest dollar</label>
            <div className="grid grid-cols-2 gap-3"><label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={recurring} onChange={e => setRecurring(e.target.checked)} />Recurring</label><Field label="Cadence"><select value={recurringCadence} onChange={e => setRecurringCadence(e.target.value)} className="field"><option>weekly</option><option>biweekly</option><option>monthly</option><option>quarterly</option></select></Field></div>
            <Field label="Accepted By / Signature Name"><input value={signatureName} onChange={e => setSignatureName(e.target.value)} className="field" /></Field>
            <Field label="Notes"><textarea value={notes} onChange={e => setNotes(e.target.value)} className="field min-h-24" /></Field>
          </section>

          <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-orange-400 font-semibold">Payment Options</h2>
            <Field label="Preferred Method"><select value={primaryPaymentMethod} onChange={e => setPrimaryPaymentMethod(e.target.value)} className="field">{Object.values(PAYMENT_METHODS).map(method => <option key={method} value={method}>{method}</option>)}</select></Field>
            <div className="space-y-3">
              {Object.entries(paymentOptions).map(([method, option]) => (
                <div key={method} className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm text-white"><input type="checkbox" checked={option.enabled} onChange={e => updatePaymentOption(method, 'enabled', e.target.checked)} />{option.label}</label>
                  {option.enabled && <><input value={option.value} onChange={e => updatePaymentOption(method, 'value', e.target.value)} placeholder="Handle, link, wallet, or instructions" className="field w-full" /><textarea value={option.instructions} onChange={e => updatePaymentOption(method, 'instructions', e.target.value)} className="field min-h-16 w-full" /></>}
                </div>
              ))}
            </div>
          </section>

          <div className="grid grid-cols-2 gap-2">
            <a href={smsHref} className="text-center bg-zinc-800 rounded-xl py-3 text-white">Text Invoice</a>
            <a href={emailHref} className="text-center bg-zinc-800 rounded-xl py-3 text-white">Email Invoice</a>
            <button onClick={printInvoice} className="bg-zinc-800 rounded-xl py-3 text-white">Print / PDF</button>
            <button onClick={duplicateInvoice} className="bg-zinc-800 rounded-xl py-3 text-white">Duplicate</button>
            <button onClick={saveInvoice} className="col-span-2 bg-orange-500 hover:bg-orange-600 rounded-xl py-3 text-white font-semibold">Save Invoice</button>
          </div>

          <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-orange-400 font-semibold">Invoice History</h2>
            <input value={invoiceSearch} onChange={e => setInvoiceSearch(e.target.value)} placeholder="Search invoices" className="field w-full" />
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {filteredInvoices.map(inv => <div key={inv.id}><button onClick={() => loadInvoice(inv)} className="w-full text-left bg-zinc-950 border border-zinc-800 rounded-xl p-3 hover:border-orange-500"><div className="flex justify-between gap-3"><span className="text-white font-medium">{inv.businessName || inv.customerName || inv.invoiceNumber}</span><span className="text-orange-400">${Number(inv.total || 0).toFixed(2)}</span></div><p className="text-xs text-zinc-500">{inv.invoiceNumber} • {inv.status} • {inv.paymentStatus}</p></button>{balance(inv)>0&&<button className="btn-secondary" onClick={()=>settle(inv)}>Mark balance paid · ${balance(inv).toFixed(2)}</button>}</div>)}
            </div>
          </section>
        </div>

        <InvoicePreview invoiceType={invoiceType} customerName={customerName} businessName={businessName} customerPhone={customerPhone} customerEmail={customerEmail} dueDate={dueDate} items={items} totals={totals} notes={notes} status={status} paymentStatus={paymentStatus} paymentOptions={enabledPaymentOptions} primaryPaymentMethod={primaryPaymentMethod} recurring={recurring} recurringCadence={recurringCadence} signatureName={signatureName} qrValue={qrValue} />
      </div>
    </div>
  )
}

function Field({ label, children }) { return <label className="block"><span className="text-xs text-zinc-400">{label}</span>{children}</label> }
function TemplateButton({ label, onClick }) { return <button type="button" onClick={onClick} className="bg-zinc-800 hover:bg-zinc-700 rounded-xl px-3 py-2 text-sm text-white">{label}</button> }

function InvoicePreview({ invoiceType, customerName, businessName, customerPhone, customerEmail, dueDate, items, totals, notes, status, paymentStatus, paymentOptions, primaryPaymentMethod, recurring, recurringCadence, signatureName, qrValue }) {
  return (
    <div className="print-area bg-white text-zinc-950 rounded-2xl p-5 h-fit sticky top-4">
      <div className="flex justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight uppercase">{MKG_BRAND.businessName}</h2>
          <p className="text-sm text-zinc-600">{MKG_BRAND.tagline}</p>
          <p className="text-xs text-zinc-600">{MKG_BRAND.phoneDisplay} | {MKG_BRAND.website} | {MKG_BRAND.email}</p>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase text-zinc-500">Invoice</p>
          <p className="font-bold">{status}</p>
          <p className="text-xs text-zinc-600">Payment: {paymentStatus}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 py-4 text-sm">
        <div>
          <p className="text-zinc-500">Bill To</p>
          <p className="font-semibold">{invoiceType === INVOICE_TYPES.B2B ? businessName || 'Business Name' : customerName || 'Customer Name'}</p>
          {invoiceType === INVOICE_TYPES.B2B && <p>{customerName}</p>}
          <p>{customerPhone}</p>
          <p>{customerEmail}</p>
        </div>
        <div className="text-right">
          <p className="text-zinc-500">Due Date</p>
          <p>{dueDate || 'Upon receipt'}</p>
          {recurring && <p className="mt-2 text-zinc-600">Recurring: {recurringCadence}</p>}
        </div>
      </div>
      <div className="border rounded-xl overflow-hidden text-sm">
        <div className="grid grid-cols-12 bg-zinc-100 font-semibold p-2">
          <div className="col-span-6">Item</div>
          <div className="col-span-2 text-right">Qty</div>
          <div className="col-span-2 text-right">Rate</div>
          <div className="col-span-2 text-right">Total</div>
        </div>
        {items.map((item, i) => (
          <div key={i} className="grid grid-cols-12 p-2 border-t">
            <div className="col-span-6">{item.description || 'Service'}</div>
            <div className="col-span-2 text-right">{item.qty}</div>
            <div className="col-span-2 text-right">{formatLineItemRate(item)}</div>
            <div className="col-span-2 text-right">${calculateLineItemTotal(item).toFixed(2)}</div>
          </div>
        ))}
      </div>
      <div className="mt-4 ml-auto max-w-xs space-y-1 text-sm">
        <Row label="Subtotal" value={totals.subtotal} />
        <Row label="Discount" value={-totals.discount} />
        <Row label="Tax" value={totals.tax} />
        <Row label="Paid" value={-Number(totals.total - totals.balanceDue || 0)} />
        <div className="flex justify-between border-t pt-2 text-lg font-black"><span>Balance Due</span><span>${totals.balanceDue.toFixed(2)}</span></div>
      </div>
      {paymentOptions.length > 0 && <div className="mt-4 p-3 bg-zinc-100 rounded-xl text-sm"><p className="font-semibold">Payment Options</p><div className="space-y-2 mt-2">{paymentOptions.map(([method, option]) => <div key={method} className={method === primaryPaymentMethod ? 'border-l-4 border-orange-500 pl-2' : ''}><p className="font-semibold">{option.label}{method === primaryPaymentMethod ? ' — Preferred' : ''}</p>{option.value && <p className="break-all">{option.value}</p>}<p className="text-zinc-600">{option.instructions}</p></div>)}</div><div className="mt-4 flex justify-center"><QRCodeCanvas value={qrValue || MKG_BRAND.businessName} size={132} /></div><p className="text-center text-xs text-zinc-500 mt-2">Scan for preferred payment details</p></div>}
      {notes && <div className="mt-4 text-sm"><p className="font-semibold">Notes</p><p className="text-zinc-600 whitespace-pre-wrap">{notes}</p></div>}
      <div className="mt-4 p-3 bg-zinc-100 rounded-xl text-sm"><p className="font-semibold">Google review</p><QRCodeCanvas value={MKG_BRAND.reviewUrl} size={112} includeMargin /><p className="text-zinc-700">{MKG_BRAND.reviewRequest}</p></div>
      <div className="mt-8 border-t pt-4 text-sm"><p className="text-zinc-500">Accepted By</p><p className="font-semibold min-h-6">{signatureName || '____________________________'}</p></div>
    </div>
  )
}
function Row({ label, value }) { return <div className="flex justify-between"><span>{label}</span><span>${Number(value || 0).toFixed(2)}</span></div> }
