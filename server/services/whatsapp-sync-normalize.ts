export type SyncItem = { phone: string, name?: string, id?: string, role?: 'user' | 'assistant', content?: string, timestamp?: string }
const phone = (value: unknown) => typeof value === 'string' && /^\+?\d{7,15}$/.test(value) ? value.replace(/^\+/, '') : ''
const asArray = (value: unknown): any[] => Array.isArray(value) ? value : []
function item(message: any, contact: string, role: 'user' | 'assistant'): SyncItem | null {
  if (!contact || typeof message?.id !== 'string' || message.id.length > 128 || !message.id) return null
  const time = Number(message.timestamp)
  if (!Number.isFinite(time) || time <= 0 || time > 4102444800) return null
  const type = typeof message.type === 'string' && /^[a-z_]{1,30}$/.test(message.type) ? message.type : 'unknown'
  const content = message.text?.body ?? message[type]?.caption ?? ('[Pesan ' + type + ']')
  return { phone: contact, id: message.id, role, content: String(content).slice(0, 20000), timestamp: new Date(time * 1000).toISOString() }
}
export function normalizeSync(field: string, value: any) {
  const items: SyncItem[] = []
  let progress: number | null = null
  let declined = false
  let skipped = 0
  const ownPhone = phone(value?.metadata?.display_phone_number)
  if (field === 'smb_app_state_sync') {
    for (const state of asArray(value?.state_sync)) {
      if (state?.type !== 'contact' || ['remove', 'delete'].includes(state.action)) continue
      const contact = state.contact
      const id = phone(contact?.phone_number)
      if (!id) { skipped++; continue }
      const name = contact?.full_name || contact?.first_name
      items.push({ phone: id, ...(typeof name === 'string' ? { name: name.slice(0, 500) } : {}) })
    }
  } else if (field === 'history') {
    for (const chunk of asArray(value?.history)) {
      const p = chunk?.metadata?.progress
      if (typeof p === 'number' && p >= 0 && p <= 100) progress = Math.max(progress ?? 0, p)
      if (asArray(chunk?.errors).some(e => e?.code === 2593109)) declined = true
      for (const thread of asArray(chunk?.threads)) {
        const peer = phone(thread?.context?.wa_id ?? thread?.id)
        for (const message of asArray(thread?.messages)) {
          const from = phone(message?.from)
          const role = peer && from === peer ? 'user' : ownPhone && from === ownPhone && peer !== ownPhone ? 'assistant' : null
          const normalized = role && item(message, peer, role)
          if (normalized) items.push(normalized); else skipped++
        }
      }
    }
    if (asArray(value?.errors).some(e => e?.code === 2593109)) declined = true
  } else if (field === 'smb_message_echoes') {
    for (const message of asArray(value?.message_echoes)) {
      const normalized = item(message, phone(message?.to), 'assistant')
      if (normalized) items.push(normalized); else skipped++
    }
  } else if (field === 'messages') {
    for (const message of asArray(value?.messages)) {
      const normalized = item(message, phone(message?.from), 'user')
      if (normalized) items.push(normalized); else skipped++
    }
  }
  return { items, progress, declined, skipped }
}
