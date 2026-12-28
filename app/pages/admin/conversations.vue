<script setup lang="ts">
import type { ChatMessage, Conversation } from '~/types/admin'
import { shallowRef, watch } from 'vue'

definePageMeta({ layout: 'admin', middleware: 'admin' })

const filterPhone = shallowRef('all')
const { data: registry } = useFetch<{ active: { phoneNumberId: string } | null, candidates: { phoneNumberId: string, label: string }[] }>('/api/admin/whatsapp-numbers', { lazy: true })
const phoneOptions = computed(() => [{ label: 'Semua nomor', value: 'all' }, ...(registry.value?.active ? [{label:'Nomor utama · ' + registry.value.active.phoneNumberId, value:registry.value.active.phoneNumberId}] : []), ...(registry.value?.candidates ?? []).filter(item => item.phoneNumberId !== registry.value?.active?.phoneNumberId).map(item => ({label:item.label + ' · ' + item.phoneNumberId, value:item.phoneNumberId})), { label:'Riwayat lama (nomor tidak tercatat)',value:'legacy' }])
const { data: conversations, status, error, refresh } = useFetch<Conversation[]>('/api/admin/conversations', { lazy: true, query: { phone: filterPhone } })

const listError = computed(() => error.value?.statusCode === 503
  ? 'Database percakapan belum siap atau tidak dapat diakses. Periksa koneksi database, lalu muat ulang.'
  : 'Daftar pelanggan gagal dimuat. Muat ulang atau masuk kembali jika sesi sudah berakhir.')

const selectedId = shallowRef<number | null>(null)
const messages = shallowRef<ChatMessage[]>([])
const loadingThread = shallowRef(false)
const threadError = shallowRef('')
const refreshKey = shallowRef(0)
const retrying = shallowRef<number | null>(null)
const retryError = shallowRef('')
interface OutboxItem { id: number, text: string, status: string, attempts: number, errorCode: number | null, canRetry: boolean, routingMatches: boolean }
const outbox = shallowRef<OutboxItem[]>([])
const labels: Record<string, string> = { queued: 'Antrean', sending: 'Belum terkonfirmasi', accepted: 'Diterima Meta (belum tentu sampai)', failed: 'Ditolak Meta', unknown: 'Belum terkonfirmasi', sent: 'Dikirim Meta (belum sampai)', delivered: 'Sampai ke perangkat', read: 'Dibaca pelanggan', delivery_failed: 'Gagal sampai ke perangkat' }
async function refreshAll() { await refresh(); refreshKey.value++ }
async function retry(item: OutboxItem) {
  if (!item.canRetry || retrying.value !== null || !window.confirm('Kirim ulang balasan ini?')) return
  retrying.value = item.id
  retryError.value = ''
  try { await $fetch(`/api/admin/outbox/${item.id}/retry`, { method: 'POST' }) }
  catch { retryError.value = 'Percobaan ulang gagal atau tidak dapat dilakukan. Periksa status terbaru.' }
  finally { retrying.value = null; refreshKey.value++ }
}

watch(filterPhone, () => { selectedId.value = null })
watch([selectedId, refreshKey, filterPhone], async ([id], _prev, onCleanup) => {
  threadError.value = ''
  messages.value = []
  outbox.value = []
  if (id === null) {
    messages.value = []
    loadingThread.value = false
    return
  }
  let cancelled = false
  onCleanup(() => {
    cancelled = true
  })
  loadingThread.value = true
  try {
    const [thread, deliveries] = await Promise.all([
      $fetch<ChatMessage[]>(`/api/admin/conversations/${id}`, { query: { phone: filterPhone.value } }),
      $fetch<OutboxItem[]>(`/api/admin/conversations/${id}/outbox`, { query: { phone: filterPhone.value } }),
    ])
    if (!cancelled) {
      messages.value = thread
      outbox.value = deliveries
    }
  }
  catch {
    if (!cancelled) threadError.value = 'Percakapan atau status pengiriman gagal dimuat. Klik Muat ulang.'
  }
  finally {
    if (!cancelled) {
      loadingThread.value = false
    }
  }
})
</script>

<template>
  <div>
    <div class="mb-6 flex items-center justify-between">
      <h1 class="text-2xl font-bold">Conversations</h1>
      <UButton icon="i-lucide-refresh-cw" color="neutral" variant="outline"  :loading="status === 'pending'" @click="refreshAll">Muat ulang</UButton>
    </div>

    <div class="mb-4 flex flex-wrap items-center gap-3"><label for="phone-filter" class="text-sm font-medium">Nomor WhatsApp</label><select id="phone-filter" v-model="filterPhone" class="rounded-md border border-default bg-default px-3 py-2 text-sm max-w-full"><option v-for="option in phoneOptions" :key="option.value" :value="option.value">{{ option.label }}</option></select></div>
    <div class="grid items-start gap-4 md:grid-cols-[280px_1fr]">
      <UCard v-if="status === 'error'">
        <p role="alert" class="text-sm text-error">{{ listError }}</p>
        <UButton class="mt-3" size="sm" variant="outline" @click="refreshAll">Coba lagi</UButton>
      </UCard>
      <div v-else-if="status === 'pending' || status === 'idle'" class="space-y-2">
        <USkeleton v-for="i in 4" :key="i" class="h-14 rounded-lg" />
      </div>

      <UCard v-else :ui="{ body: 'p-0 sm:p-0' }">
        <button
          v-for="conversation in conversations"
          :key="conversation.id"
          type="button"
          class="flex w-full flex-col border-b border-default px-4 py-3 text-left last:border-b-0 hover:bg-elevated/50"
          :class="{ 'bg-primary/10': conversation.id === selectedId }"
          @click="selectedId = conversation.id"
        >
          <span class="font-medium">{{ conversation.name || conversation.waId }}</span>
          <span class="text-xs text-muted">
            {{ conversation.messageCount }} messages
            <template v-if="conversation.lastMessageAt">
              · {{ formatDateTime(conversation.lastMessageAt) }}
            </template>
          </span>
        </button>
        <div v-if="status === 'success' && conversations?.length === 0" class="space-y-3 p-4 text-sm">
          <p class="font-medium">Belum ada percakapan masuk.</p>
          <p class="text-muted">Database berhasil dibaca. Kirim pesan baru dari WhatsApp ke nomor bisnis yang terhubung, lalu klik Muat ulang.</p>
          <UButton to="/admin/whatsapp" size="sm" variant="outline" icon="i-lucide-settings">Periksa koneksi WhatsApp</UButton>
        </div>
      </UCard>

      <div>
        <p v-if="selectedId === null" class="p-4 text-muted">
          Pilih percakapan untuk membaca pesan.
        </p>
        <div v-else-if="loadingThread" class="space-y-2">
          <USkeleton class="h-10 w-2/3 rounded-lg" />
          <USkeleton class="ml-auto h-10 w-2/3 rounded-lg" />
          <USkeleton class="h-10 w-1/2 rounded-lg" />
        </div>
        <p v-else-if="threadError" class="text-error text-sm">{{ threadError }}</p>
        <template v-else>
          <AdminChatThread :messages="messages" />
          <UCard v-if="outbox.length" class="mt-4">
            <h2 class="font-semibold mb-3">Status pengiriman bot</h2>
            <p v-if="retryError" class="text-error text-sm mb-2">{{ retryError }}</p>
            <div v-for="item in outbox" :key="item.id" class="border-b border-default py-3 last:border-0">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-medium">{{ labels[item.status] || item.status }}</span>
                <UButton v-if="item.canRetry" size="xs" variant="outline" :loading="retrying === item.id" :disabled="retrying !== null" @click="retry(item)">Kirim ulang</UButton>
              </div>
              <p class="text-xs text-muted">Percobaan: {{ item.attempts }}<span v-if="item.errorCode"> · Kode Meta: {{ item.errorCode }}</span></p>
              <p v-if="item.status === 'delivery_failed'" class="text-sm text-error">Meta melaporkan kegagalan pengiriman. Periksa kode Meta sebelum mengirim ulang.</p>
              <p v-if="!item.routingMatches && ['queued','failed'].includes(item.status)" class="text-xs text-muted">Kirim ulang diblokir: nomor asal tidak aktif atau belum tercatat.</p>
              <p class="text-sm whitespace-pre-wrap break-words mt-1">{{ item.text }}</p>
            </div>
          </UCard>
        </template>
      </div>
    </div>
  </div>
</template>
