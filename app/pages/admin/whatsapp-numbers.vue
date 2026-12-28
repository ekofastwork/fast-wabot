<script setup lang="ts">
definePageMeta({ layout: 'admin', middleware: 'admin' })
type Route = { wabaId: string, phoneNumberId: string }
type Candidate = Route & { id: number, label: string, coexistence: boolean | null, enabled: boolean, createdAt: string }
type Registry = { active: Route | null, candidates: Candidate[], registryReady: boolean }
const { data, status, error, refresh } = useFetch<Registry>('/api/admin/whatsapp-numbers', { lazy: true })
const label = ref('')
const wabaId = ref('')
const phoneNumberId = ref('')
const busy = ref(false)
const toggling = ref<number | null>(null)
const notice = ref('')
const failure = ref('')
const valid = computed(() => label.value.trim().length > 0 && label.value.trim().length <= 100 && /^\d{5,30}$/.test(wabaId.value.trim()) && /^\d{5,30}$/.test(phoneNumberId.value.trim()))
const candidates = computed(() => data.value?.candidates.filter(item => item.phoneNumberId !== data.value?.active?.phoneNumberId) ?? [])
async function addNumber() {
  if (!valid.value || !data.value?.registryReady || busy.value) return
  busy.value = true
  failure.value = ''
  notice.value = ''
  try {
    await $fetch('/api/admin/whatsapp-numbers', { method: 'POST', body: { label: label.value.trim(), wabaId: wabaId.value.trim(), phoneNumberId: phoneNumberId.value.trim() } })
    notice.value = 'Nomor terverifikasi dan tersimpan sebagai kandidat. Nomor aktif tetap tidak berubah.'
    label.value = ''; wabaId.value = ''; phoneNumberId.value = ''
    await refresh()
  } catch (e: any) {
    const code = e?.statusCode ?? e?.response?.status
    failure.value = code === 422 ? 'Meta tidak dapat memverifikasi nomor, WABA atau izin token saat ini. Periksa ID dan akses di WhatsApp Manager.' :
      code === 409 ? 'Nomor sudah aktif atau tersimpan.' : code === 503 ? 'Database daftar nomor belum siap. Coba lagi setelah migrasi.' : 'Gagal menyimpan nomor. Periksa sesi dan masukan.'
  } finally { busy.value = false }
}
async function toggleNumber(item: Candidate) {
  if (toggling.value !== null || !window.confirm(item.enabled ? 'Nonaktifkan routing bot untuk nomor ini? Pengiriman yang sedang diproses mungkin tetap selesai.' : 'Aktifkan routing dan balasan AI untuk nomor ini? Aplikasi akan berlangganan webhook WABA bila diperlukan.')) return
  toggling.value = item.id
  notice.value = ''; failure.value = ''
  try {
    await $fetch('/api/admin/whatsapp-numbers/' + item.id, { method: 'PATCH', body: { enabled: !item.enabled } })
    await refresh()
    notice.value = item.enabled ? 'Routing nomor dinonaktifkan.' : 'Routing nomor diaktifkan. Kirim pesan uji untuk memastikan koneksi.'
  } catch (e: any) {
    failure.value = (e?.statusCode ?? e?.response?.status) === 422 ? 'Meta menolak verifikasi nomor. Periksa izin token dan status akun.' : 'Perubahan belum berhasil. Periksa langganan webhook dan muat ulang.'
  } finally { toggling.value = null }
}
</script>

<template>
  <div class="max-w-4xl space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div><h1 class="text-2xl font-bold">Manajemen Nomor WhatsApp</h1><p class="text-sm text-muted">Kelola daftar nomor Meta yang sudah terdaftar, tanpa mengganti koneksi aktif.</p></div>
      <UButton icon="i-lucide-refresh-cw" variant="outline" :loading="status === 'pending'" @click="refresh()">Muat ulang</UButton>
    </div>
    <UAlert v-if="error" color="error" title="Gagal memuat daftar nomor" description="Muat ulang atau masuk kembali." />
    <UCard v-if="data?.active">
      <div class="flex justify-between items-center gap-2"><h2 class="font-semibold">Nomor aktif</h2><UBadge color="success">Routing aktif</UBadge></div>
      <dl class="mt-3 grid gap-2 text-sm sm:grid-cols-2"><div><dt class="text-muted">WABA ID</dt><dd class="break-all">{{ data.active.wabaId }}</dd></div><div><dt class="text-muted">Phone Number ID</dt><dd class="break-all">{{ data.active.phoneNumberId }}</dd></div></dl>
      <UButton class="mt-3" to="/admin/whatsapp" variant="outline" size="sm">Diagnostik koneksi</UButton>
    </UCard>
    <UCard>
      <h2 class="font-semibold text-lg">Tambah nomor WhatsApp</h2>
      <p class="mt-1 text-sm text-muted">Daftarkan nomor terlebih dahulu di WhatsApp Manager. Masukkan ID aset yang dapat diakses token server, bukan nomor HP atau token.</p>
      <UAlert v-if="data && !data.registryReady" class="mt-3" color="warning" title="Database daftar nomor belum tersedia" description="Fitur simpan menunggu migrasi tabel baru. Koneksi aktif tetap berjalan." />
      <form class="mt-4 space-y-3" @submit.prevent="addNumber">
        <UFormField label="Nama nomor"><UInput v-model="label" class="w-full" placeholder="Contoh: Toko cabang" maxlength="100" /></UFormField>
        <div class="grid gap-3 sm:grid-cols-2">
          <UFormField label="WABA ID"><UInput v-model="wabaId" class="w-full" placeholder="ID akun WhatsApp Business" inputmode="numeric" /></UFormField>
          <UFormField label="Phone Number ID"><UInput v-model="phoneNumberId" class="w-full" placeholder="ID nomor dari Meta" inputmode="numeric" /></UFormField>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton type="submit" icon="i-lucide-plus" :disabled="!valid || !data?.registryReady" :loading="busy">Verifikasi & simpan nomor</UButton>
          <UButton to="https://business.facebook.com/wa/manage/" target="_blank" rel="noopener noreferrer" variant="outline" icon="i-lucide-external-link">WhatsApp Manager</UButton>
        </div>
      </form>
    </UCard>
    <UAlert v-if="toggling === null && (notice || failure)" :color="failure ? 'error' : 'success'" :title="failure || notice" />
    <UCard>
      <h2 class="font-semibold">Nomor kandidat</h2><p class="text-sm text-muted mt-1">Aktifkan hanya nomor yang siap menerima pesan dan balasan AI. Katalog, pelanggan, keranjang, dan pesanan tetap satu toko.</p>
      <p v-if="status === 'pending'" class="mt-4 text-sm text-muted">Memuat...</p>
      <p v-else-if="data?.registryReady && !candidates.length" class="mt-4 text-sm text-muted">Belum ada nomor kandidat.</p>
      <div v-for="item in candidates" :key="item.id" class="border-t border-default pt-3 mt-3">
        <div class="flex flex-wrap items-center justify-between gap-2"><p class="font-medium">{{ item.label }}</p><UBadge :color="item.enabled ? 'success' : 'warning'">{{ item.enabled ? 'Routing aktif' : 'Belum aktif' }}</UBadge></div>
        <p class="mt-1 text-sm break-all">WABA: {{ item.wabaId }} · Phone ID: {{ item.phoneNumberId }}</p>
        <p class="text-xs text-muted mt-1">Coexistence saat verifikasi: {{ item.coexistence === true ? 'Terdeteksi' : item.coexistence === false ? 'Tidak aktif' : 'Belum terverifikasi' }}</p>
        <UButton class="mt-2" size="sm" :color="item.enabled ? 'neutral' : 'primary'" variant="outline" :loading="toggling === item.id" :disabled="toggling !== null" @click="toggleNumber(item)">{{ item.enabled ? 'Nonaktifkan' : 'Aktifkan routing' }}</UButton>
      </div>
    </UCard>
    <UAlert color="info" title="Embedded Signup belum aktif" description="Onboarding nomor dari WhatsApp Business App dan sinkronisasi percakapan membutuhkan tahap integrasi berikutnya. Jangan hapus akun WhatsApp Business di HP." />
  </div>
</template>
