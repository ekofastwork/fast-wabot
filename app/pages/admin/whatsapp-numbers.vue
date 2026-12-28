<script setup lang="ts">
definePageMeta({ layout: 'admin', middleware: 'admin' })
type Route = { wabaId: string, phoneNumberId: string }
type Candidate = Route & { id: number, label: string, coexistence: boolean | null, enabled: boolean, createdAt: string, onboardingStatus?: string, contactsSyncStatus?: string, historySyncStatus?: string, syncProgress?: number }
type Registry = { active: Route | null, candidates: Candidate[], registryReady: boolean, primaryDisabled?: boolean }
const { data, status, error, refresh } = useFetch<Registry>('/api/admin/whatsapp-numbers', { lazy: true })
type SignupConfig = { appId: string, configId: string, configured: boolean, ready: boolean, missingFields: string[], callbackMatches: boolean }
const { data: signup, refresh: refreshSignup } = useFetch<SignupConfig>('/api/admin/whatsapp-coexistence/config', { lazy: true })
const sdkReady = ref(false)
const signupBusy = ref(false)
const syncBusy = ref(false)
const syncNotice = ref('')
const sdkFailure = ref('')
let code = ''
let assets: { wabaId: string, phoneNumberId: string } | null = null
let signupTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false
type FBSDK = { init: (options: Record<string, unknown>) => void, login: (callback: (response: any) => void, options: Record<string, unknown>) => void }
const fb = () => (window as Window & { FB?: FBSDK }).FB
function stopSignup(message?: string) {
  clearTimeout(signupTimer)
  signupBusy.value = false; code = ''; assets = null
  if (message) sdkFailure.value = message
}
async function finishSignup() {
  if (!signupBusy.value || !code || !assets || disposed) return
  const body = { code, ...assets }
  code = ''; assets = null; clearTimeout(signupTimer)
  try {
    const result = await $fetch<{ onboardingStatus: string, verificationIssues?: string[] }>('/api/admin/whatsapp-coexistence/signup', { method: 'POST', body })
    syncNotice.value = result.onboardingStatus === 'pending_verification' ? 'Token tersimpan aman. Verifikasi Meta belum selesai: ' + (result.verificationIssues || []).join('; ') + '. Gunakan Periksa ulang verifikasi, tanpa signup ulang.' : result.onboardingStatus === 'connected' ? 'Nomor terhubung; permintaan sinkronisasi diproses Meta. Aktifkan bot secara terpisah.' : 'Nomor terverifikasi. Lanjutkan onboarding untuk menyelesaikan langganan webhook.'
    await refresh()
  } catch (e: any) { sdkFailure.value = e?.data?.statusMessage || 'Signup belum berhasil. Periksa konfigurasi Meta dan daftar nomor.'; await refresh() }
  finally { stopSignup() }
}
function onMetaMessage(event: MessageEvent) {
  if (!signupBusy.value || disposed) return
  let origin: URL
  try { origin = new URL(event.origin) } catch { return }
  if (origin.protocol !== 'https:' || !(origin.hostname === 'facebook.com' || origin.hostname.endsWith('.facebook.com'))) return
  let message: any
  try { message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
  if (message?.type !== 'WA_EMBEDDED_SIGNUP') return
  if (message.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
    const data = message.data
    const ids = data?.messaging_account_ids
    if (data?.is_on_biz_app !== true || !Array.isArray(ids) || ids.length !== 1 || !/^\d{5,30}$/.test(String(ids[0])) || !/^\d{5,30}$/.test(String(data.phone_number_id))) {
      stopSignup('Data Coexistence v5 tidak lengkap atau terdapat lebih dari satu akun.'); return
    }
    assets = { wabaId: String(ids[0]), phoneNumberId: String(data.phone_number_id) }
    void finishSignup()
  } else if (message.event === 'CANCEL' || message.event === 'ERROR' || message.event === 'FINISH') {
    stopSignup('Signup dibatalkan, gagal, atau bukan alur WhatsApp Business App Coexistence.')
  }
}
function initSdk() {
  if (disposed || !signup.value?.ready) return
  if (fb()) { fb()!.init({ appId: signup.value.appId, xfbml: false, version: 'v27.0' }); sdkReady.value = true; return }
  const existing = document.getElementById('facebook-jssdk')
  if (existing) return
  const script = document.createElement('script')
  script.id = 'facebook-jssdk'; script.src = 'https://connect.facebook.net/en_US/sdk.js'; script.async = true; script.defer = true
  script.onload = () => { if (fb() && !disposed) initSdk() }
  script.onerror = () => { sdkFailure.value = 'SDK Meta gagal dimuat. Periksa pemblokir skrip atau koneksi internet.'; script.remove() }
  document.head.appendChild(script)
}
onMounted(() => { window.addEventListener('message', onMetaMessage); watch(signup, initSdk, { immediate: true }) })
onBeforeUnmount(() => { disposed = true; window.removeEventListener('message', onMetaMessage); stopSignup() })
function startSignup() {
  if (!signup.value?.ready || !sdkReady.value || signupBusy.value || !fb()) return
  signupBusy.value = true; sdkFailure.value = ''; syncNotice.value = ''; code = ''; assets = null
  signupTimer = setTimeout(() => stopSignup('Sesi selesai atau kedaluwarsa. Coba kembali.'), 15 * 60 * 1000)
  try {
    fb()!.login(response => {
      if (!signupBusy.value || disposed) return
      if (typeof response?.authResponse?.code !== 'string') { stopSignup('Meta tidak mengembalikan kode otorisasi.'); return }
      code = response.authResponse.code
      void finishSignup()
    }, { config_id: signup.value.configId, response_type: 'code', override_default_response_type: true, extras: { version: 'v5' } })
  } catch { stopSignup('Popup Meta gagal dibuka.') }
}
async function processSync() {
  syncBusy.value = true; sdkFailure.value = ''
  try {
    const result = await $fetch<{ processed: number, pending: number }>('/api/admin/whatsapp-coexistence/process', { method: 'POST', body: {} })
    syncNotice.value = result.processed + ' bagian diproses; ' + result.pending + ' bagian masih menunggu. Meta mungkin masih mengirim riwayat.'
    await refresh()
  } catch { sdkFailure.value = 'Antrean belum berhasil diproses. Data tetap tersimpan.' }
  finally { syncBusy.value = false }
}
async function resumeSignup(id: number) {
  syncBusy.value = true; sdkFailure.value = ''
  try { const result = await $fetch<{ onboardingStatus: string, verificationIssues?: string[] }>('/api/admin/whatsapp-coexistence/resume', { method: 'POST', body: { id } }); await refresh(); syncNotice.value = result.onboardingStatus === 'pending_verification' ? 'Verifikasi Meta masih tertunda: ' + (result.verificationIssues || []).join('; ') : 'Status onboarding diperbarui.' }
  catch { sdkFailure.value = 'Onboarding belum selesai. Periksa koneksi Meta.' }
  finally { syncBusy.value = false }
}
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
async function deletePrimary() {
  if (toggling.value !== null || !window.confirm('Lepas nomor utama dari FAST WABOT STORE? Bot akan berhenti menerima dan mengirim WhatsApp melalui nomor ini. Nomor dan akun Meta tidak dihapus.')) return
  toggling.value = -1; notice.value = ''; failure.value = ''
  try { await $fetch('/api/admin/whatsapp-primary', { method: 'DELETE', body: {} }); await refresh(); notice.value = 'Nomor utama berhasil dilepas dari aplikasi. Koneksi Meta tetap ada.' }
  catch { failure.value = 'Nomor utama belum berhasil dilepas. Pastikan migrasi database sudah diterapkan lalu muat ulang.' }
  finally { toggling.value = null }
}
async function deleteNumber(item: Candidate) {
  if (toggling.value !== null || !window.confirm('Hapus nomor ' + item.label + ' (' + item.phoneNumberId + ') dari daftar terdaftar? Data koneksi tersimpan untuk nomor ini akan dihapus.')) return
  toggling.value = item.id
  notice.value = ''; failure.value = ''
  try {
    await $fetch('/api/admin/whatsapp-numbers/' + item.id, { method: 'DELETE', body: {} })
    await refresh()
    notice.value = 'Nomor ' + item.label + ' berhasil dihapus dari daftar.'
  } catch (e: any) {
    const code = e?.statusCode ?? e?.response?.status
    failure.value = code === 409 ? 'Nonaktifkan routing nomor ini terlebih dahulu sebelum menghapus.' : code === 404 ? 'Nomor sudah tidak ada di daftar.' : 'Nomor belum berhasil dihapus. Coba muat ulang.'
  } finally { toggling.value = null }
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
      <div class="mt-3 flex flex-wrap gap-2"><UButton to="/admin/whatsapp" variant="outline" size="sm">Diagnostik koneksi</UButton><UButton color="error" variant="soft" size="sm" icon="i-lucide-trash-2" :loading="toggling === -1" :disabled="toggling !== null" @click="deletePrimary">Hapus Nomor Utama</UButton></div>
    </UCard>
    <UAlert v-else-if="data?.primaryDisabled" color="warning" title="Nomor utama sudah dilepas" description="Aplikasi tidak menggunakan nomor utama dari konfigurasi. Nomor Meta tetap terdaftar dan dapat disambungkan kembali melalui pengaturan server." />
    <UCard>
      <h2 class="font-semibold text-lg">Hubungkan WhatsApp Business di HP</h2>
      <p class="mt-1 text-sm text-muted">Embedded Signup v5 · Coexistence. Login Meta, pilih nomor WhatsApp Business yang sudah digunakan, lalu ikuti instruksi di HP. Jangan hapus akun atau aplikasi WhatsApp Business. Izinkan berbagi kontak dan riwayat jika diminta.</p>
      <p v-if="signup && !signup.ready" class="mt-3 text-sm text-warning">Konfigurasi Meta belum siap. {{ !signup.callbackMatches ? 'Callback webhook belum cocok. ' : '' }}{{ signup.missingFields.length ? 'Field yang belum terverifikasi: ' + signup.missingFields.join(', ') : '' }}</p>
      <div class="mt-4 flex flex-wrap gap-2">
        <UButton icon="i-lucide-smartphone" :loading="signupBusy" :disabled="!signup?.ready || !sdkReady || !data?.registryReady" @click="startSignup">Hubungkan melalui Meta</UButton>
        <UButton variant="outline" @click="refreshSignup()">Periksa konfigurasi</UButton>
        <UButton variant="outline" :loading="syncBusy" @click="processSync">Proses antrean sinkronisasi</UButton>
      </div>
      <UAlert v-if="sdkFailure || syncNotice" class="mt-3" :color="sdkFailure ? 'error' : 'info'" :title="sdkFailure || syncNotice" />
      <p class="mt-3 text-xs text-muted">Riwayat tidak memicu AI. Media dicatat sebagai keterangan, bukan file. Kontak tanpa nomor telepon tidak diimpor.</p>
    </UCard>
    <UCard>
      <h2 class="font-semibold text-lg">Tambah nomor WhatsApp secara manual</h2>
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
        <div v-if="item.onboardingStatus" class="mt-2 text-sm space-y-1">
          <p>Onboarding: {{ item.onboardingStatus }}</p>
          <p>Kontak: {{ item.contactsSyncStatus || 'Belum diminta' }} · Riwayat: {{ item.historySyncStatus || 'Belum diminta' }}<span v-if="item.syncProgress != null"> · Progress Meta: {{ item.syncProgress }}%</span></p>
          <UButton v-if="['pending_verification', 'verified'].includes(item.onboardingStatus || '') || (item.onboardingStatus === 'connected' && (!item.contactsSyncStatus || !item.historySyncStatus))" size="sm" variant="outline" :loading="syncBusy" @click="resumeSignup(item.id)">{{ item.onboardingStatus === 'pending_verification' ? 'Periksa ulang verifikasi' : 'Lanjutkan onboarding' }}</UButton>
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          <UButton size="sm" :color="item.enabled ? 'neutral' : 'primary'" variant="outline" :loading="toggling === item.id" :disabled="toggling !== null || (!!item.onboardingStatus && item.onboardingStatus !== 'connected' && !item.enabled)" @click="toggleNumber(item)">{{ item.enabled ? 'Nonaktifkan' : 'Aktifkan routing' }}</UButton>
          <UButton size="sm" color="error" variant="soft" icon="i-lucide-trash-2" :loading="toggling === item.id" :disabled="toggling !== null || item.enabled" @click="deleteNumber(item)">Hapus nomor</UButton>
        </div>
      </div>
    </UCard>

  </div>
</template>

