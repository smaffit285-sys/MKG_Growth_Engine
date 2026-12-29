import { useState } from 'react'
import { serviceCall } from '../lib/services'
export default function Restore() {
  const [text, edit] = useState(''),
    [preview, show] = useState(null),
    [busy, wait] = useState(false),
    [status, set] = useState('')
  async function run(confirm = false) {
    wait(true)
    try {
      const result = await serviceCall({
        action: 'restore',
        text,
        confirmed: confirm ? preview.plan : null,
      })
      if (confirm) {
        set(
          result.saved +
            ' historical visits linked. Payment records preserved.',
        )
        edit('')
        show(null)
      } else {
        show(result)
        set('Preview only. Check every name and date before saving.')
      }
    } catch (e) {
      show(null)
      set(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <details className="surface-card p-4 space-y-3">
      <summary className="cursor-pointer text-cyan-200">
        Restore confirmed service dates
      </summary>
      <p>
        Up to 50 existing invoices. Enter one line per job using invoice number
        | YYYY-MM-DD | total | person, business or existing | exact billed name.
        Use existing for verified profiles only. No texts or new charges.
      </p>
      <textarea
        className="field w-full min-h-36"
        aria-label="Historical invoices"
        value={text}
        disabled={busy}
        onChange={(e) => {
          edit(e.target.value)
          show(null)
          set('')
        }}
      />
      <button
        disabled={!text || busy}
        className="btn-secondary"
        onClick={() => run()}
      >
        Preview history
      </button>
      <p role="status">{status}</p>
      {preview && (
        <>
          <p>
            {preview.plan.length} confirmed matches · {preview.held.length} held
          </p>
          {preview.held.map((x) => (
            <p key={x.number}>
              {x.number} · {x.reason}
            </p>
          ))}
          {preview.plan.map((x) => (
            <p key={x.number}>
              {x.day} · {x.label} ·{' '}
              {x.create ? 'New profile' : 'Existing profile'}
              {x.commercial ? ' · Commercial' : ''}
            </p>
          ))}
          {!!preview.plan.length && (
            <button
              className="btn-primary"
              disabled={busy}
              onClick={() => run(true)}
            >
              Save confirmed visits
            </button>
          )}
        </>
      )}
    </details>
  )
}
