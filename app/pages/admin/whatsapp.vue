<script setup lang="ts">
definePageMeta({ layout: 'admin', middleware: 'admin' })

type DiagnosticError = { httpStatus: number | null, code: number | null }
type Connection = {
  wabaId: string, appId: string, phoneNumberId: string, configured: boolean,
  tokenValid: boolean | null, tokenAppMatches: boolean | null,
  managementPermission: boolean | null, messagingPermission: boolean | null,
  phoneLinked: boolean | null, phoneLinkedNormal: boolean | null, phoneLinkedSandbox: boolean | null,
  phoneAccessible: boolean | null, availablePhoneIds: string[], tokenWabaIds: string[], appSubscribed: boolean | null, canSubscribe: boolean,
  businessAppConnected: boolean | null, cloudApi: boolean | null, coexistence: boolean | null,
  expiresAt: number | null, errors: Record<string, DiagnosticError | null>,
}
const data = ref<Connection | null>(null)
const pending = ref(false)
const candidateMode = ref(false)
const notice = ref('')
const failure = ref('')
const checks = computed(() => data.value ? [
  { label: 'Konfigurasi server lengkap', value: data.value.configured },
  { label: 'Access token valid', value: data.value.tokenValid },
  { label: 'Token milik aplikasi ini', value: data.value.tokenAppMatches },
  { label: 'Izin whatsapp_business_management', value: data.value.managementPermission },
  { label: 'Izin whatsapp_business_messaging', value: data.value.messagingPermission },
  { label: 'Phone Number ID dapat diakses langsung', value: data.value.phoneAccessible },
  { label: 'Nomor di daftar WABA biasa', value: data.value.phoneLinkedNormal },
  { label: 'Nomor di daftar WABA sandbox', value: data.value.phoneLinkedSandbox },
  { label: 'Nomor terkait WABA (biasa atau sandbox)', value: data.value.phoneLinked },
  { label: 'Aplikasi berlangganan webhook WABA', value: data.value.appSubscribed },
] : [])
const diagnostics = computed(() => data.value ? Object.entries(data.value.errors).filter(([,error]) => error !== null) : [])
const expired = computed(() => data.value?.tokenValid === false || diagnostics.value.some(([name,error]) => name === 'token' && error?.code === 190))
const accountLocked = computed(() => diagnostics.value.some(([,error]) => error?.code === 131031))
const displayStatus = (value: boolean | null) => value === true ? 'Berhasil' : value === false ? 'Belum sesuai' : 'Belum terverifikasi'
async function check(candidate = false) {
  candidateMode.value = candidate
  pending.value = true
  notice.value = ''
  failure.value = ''
  data.value = null
  try { data.value = candidate ? await $fetch<Connection>('/api/admin/whatsapp-candidate', { query: { wabaId: '1841088763862164', phoneNumberId: '1445884345284058' } }) : await $fetch<Connection>('/api/admin/whatsapp-connection') }
  catch { failure.value = 'Pemeriksaan gagal. Pastikan Anda masih masuk dashboard, kemudian coba lagi.' }
  finally { pending.value = false }
}
async function subscribe() {
  if (candidateMode.value || !data.value?.canSubscribe || pending.value) return
  if (!window.confirm('Hubungkan aplikasi Ecommerce WA Bot ke WABA ' + data.value.wabaId + '? Meta akan mengirim event akun ini ke webhook yang sudah dikonfigurasi.')) return
  pending.value = true
  notice.value = ''
  failure.value = ''
  try {
    const result = await $fetch<{ changed: boolean, verified: boolean, status: Connection, error: DiagnosticError | null }>('/api/admin/whatsapp-connection', { method: 'POST', body: { confirm: true } })
    data.value = result.status
    if (result.verified) notice.value = 'Langganan WABA terverifikasi. Kirim pesan WhatsApp baru untuk uji webhook.'
    else if (result.error) failure.value = 'Meta menolak permintaan. Kode: ' + (result.error.code ?? 'tidak tersedia')
    else failure.value = 'Langganan belum terverifikasi. Periksa status dan konfigurasi sebelum mencoba kembali.'
  }
  catch { failure.value = 'Tidak dapat mengonfirmasi hasil. Klik Periksa koneksi sebelum mencoba ulang.' }
  finally { pending.value = false }
}
</script>

<template>
  <div class="max-w-3xl space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold">Koneksi WhatsApp</h1>
        <p class="text-sm text-muted mt-1">Periksa token, akun bisnis, dan langganan webhook Meta.</p>
      </div>
      <div class="flex flex-wrap gap-2"><UButton to="/admin/whatsapp-numbers" icon="i-lucide-plus" variant="outline">Tambah nomor</UButton><UButton icon="i-lucide-refresh-cw" :loading="pending" @click="check()">Periksa koneksi</UButton></div>
    </div>
    <UCard><div class="flex flex-wrap items-center justify-between gap-3"><div><p class="font-semibold">Nomor asli +62 895-3227-83720</p><p class="text-sm text-muted">Periksa akses token saat ini ke WABA baru tanpa mengganti nomor aktif.</p></div><UButton variant="outline" :loading="pending" @click="check(true)">Periksa kandidat nomor asli</UButton></div></UCard>
    <UAlert v-if="candidateMode && data" color="info" title="Pemeriksaan kandidat (bukan nomor aktif)" description="Tidak mengubah konfigurasi atau langganan webhook." />
    <UAlert v-if="notice" color="success" title="Koneksi" :description="notice" />
    <UAlert v-if="failure" color="error" title="Perlu perhatian" :description="failure" />
    <UCard v-if="!data && !pending && !failure">
      <p class="text-sm text-muted">Klik Periksa koneksi. Pemeriksaan tidak mengirim pesan WhatsApp atau mengubah data pelanggan.</p>
    </UCard>
    <UCard v-if="data">
      <dl class="grid grid-cols-1 gap-3 sm:grid-cols-3 text-sm mb-5">
        <div><dt class="text-muted">WABA ID</dt><dd class="font-medium break-all">{{ data.wabaId }}</dd></div>
        <div><dt class="text-muted">App ID</dt><dd class="font-medium break-all">{{ data.appId }}</dd></div>
        <div><dt class="text-muted">Phone Number ID</dt><dd class="font-medium break-all">{{ data.phoneNumberId }}</dd></div>
      </dl>
      <div v-for="item in checks" :key="item.label" class="flex flex-wrap justify-between items-center gap-2 border-t border-default py-3">
        <span class="text-sm">{{ item.label }}</span>
        <UBadge :color="item.value === true ? 'success' : item.value === false ? 'error' : 'warning'" variant="subtle">{{ displayStatus(item.value) }}</UBadge>
      </div>
      <div class="mt-4 rounded-lg border border-default p-3 text-sm space-y-2">
        <p class="font-semibold">WhatsApp Coexistence</p>
        <div class="flex justify-between gap-2"><span>WhatsApp Business App terhubung</span><UBadge :color="data.businessAppConnected === true ? 'success' : 'neutral'">{{ displayStatus(data.businessAppConnected) }}</UBadge></div>
        <div class="flex justify-between gap-2"><span>Platform Cloud API</span><UBadge :color="data.cloudApi === true ? 'success' : 'neutral'">{{ displayStatus(data.cloudApi) }}</UBadge></div>
        <div class="flex justify-between gap-2"><span>Status nomor Coexistence di Meta</span><UBadge :color="data.coexistence === true ? 'success' : 'warning'">{{ data.coexistence === true ? 'Terdeteksi' : data.coexistence === false ? 'Tidak aktif' : 'Belum terverifikasi' }}</UBadge></div>
        <p class="text-muted">Pemeriksaan hanya membaca status nomor di Meta. Embedded Signup dan sinkronisasi belum tersedia; jangan hapus akun WhatsApp Business di HP.</p>
      </div>
      <UAlert v-if="accountLocked" color="warning" class="mt-4" title="Meta 131031 — akun bisnis terkunci" description="Periksa WhatsApp Manager dan Business Support Home sebelum mencoba mengirim pesan kembali." />
      <div class="mt-4 rounded-lg border border-default p-3 text-sm space-y-2">
        <p class="font-medium">Phone Number ID yang ditemukan di WABA</p>
        <p v-if="!data.availablePhoneIds.length" class="text-muted">Tidak ada ID nomor yang dikembalikan oleh pemeriksaan.</p>
        <p v-for="id in data.availablePhoneIds" :key="id" class="font-mono break-all">{{ id }}</p>
        <p class="font-medium mt-3">WABA target dari izin token (jika diberikan Meta)</p>
        <p v-if="!data.tokenWabaIds.length" class="text-muted">Meta tidak memberikan target WABA spesifik.</p>
        <p v-for="id in data.tokenWabaIds" :key="id" class="font-mono break-all">{{ id }}</p>
      </div>
      <p v-if="data.expiresAt" class="text-xs text-muted mt-2">Token berakhir: {{ new Date(data.expiresAt * 1000).toLocaleString('id-ID') }}</p>
      <UAlert v-if="expired" class="mt-4" color="warning" title="Token tidak valid atau kedaluwarsa" description="Perbarui token pada pengaturan Vercel, redeploy, lalu periksa kembali. Jangan bagikan token melalui chat." />
      <div v-if="diagnostics.length" class="text-sm mt-4 text-muted">
        <p v-for="[name,error] in diagnostics" :key="name">{{ name }}: HTTP {{ error?.httpStatus ?? 'tidak tersedia' }} · Kode Meta {{ error?.code ?? 'tidak tersedia' }}</p>
      </div>
      <div class="mt-5 flex flex-wrap items-center gap-3">
        <UButton v-if="data.canSubscribe && !candidateMode" icon="i-lucide-link" :loading="pending" @click="subscribe">Hubungkan WABA</UButton>
        <span v-if="data.appSubscribed === false && !data.canSubscribe" class="text-sm text-muted">Cocokkan Phone Number ID dan WABA dengan daftar yang ditemukan. Langganan tidak dilakukan sebelum keterkaitan nomor terverifikasi.</span>
        <NuxtLink to="/admin/conversations" class="text-sm text-primary underline">Buka Conversations</NuxtLink>
      </div>
    </UCard>
  </div>
</template>
