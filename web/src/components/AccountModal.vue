<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NRadio, NRadioGroup } from 'naive-ui/es/radio'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useScanMethods } from '@/composables/useScanMethods'

type Platform = 'qq' | 'wx'
type ScanStatus = 'queued' | 'creating' | 'waiting_scan' | 'scanned' | 'authorizing' | 'releasing' | 'completed' | 'cancelled' | 'expired' | 'failed'
interface ScanTask {
  id: string
  status: ScanStatus
  qrImage?: string
  error?: string
  errorType?: string
}

const props = defineProps<{
  show: boolean
  editData?: { id?: string | number, name?: string, platform?: string } | null
}>()

const emit = defineEmits(['close', 'saved'])
const taskPath = '/api/account-scan/tasks'
const terminal = new Set<ScanStatus>(['completed', 'cancelled', 'failed', 'expired'])
const messages: Record<ScanStatus, string> = {
  queued: '正在等待扫码通道',
  creating: '正在生成二维码',
  waiting_scan: '请打开手机应用扫码',
  scanned: '已扫码，请在手机上确认',
  authorizing: '正在获取授权并保存账号',
  releasing: '正在释放扫码通道',
  completed: '账号已保存',
  cancelled: '扫码已取消',
  expired: '扫码任务已过期，请重新获取',
  failed: '',
}

const form = reactive({ name: '', code: '', platform: 'qq' as Platform })
const loading = ref(false)
const errorMessage = ref('')
const activeLoginTab = ref<'code' | Platform>('code')
const editPlatform = computed<Platform>(() => props.editData?.platform === 'wx' ? 'wx' : 'qq')
const {
  settings, available: availablePlatforms, channel: wxChannel, channels: wxChannels,
  channelState, canStartWx, canUse, load, loadChannels, clear,
} = useScanMethods(async (path) => {
  const response = await api.get(path, { skipErrorToast: true, timeout: 6000 } as any)
  return response.data?.data
}, () => props.editData ? editPlatform.value : undefined)

const scan = ref<ScanTask | null>(null)
const scanStarting = ref(false)
const scanError = ref('')
const scanInProgress = computed(() => scanStarting.value || (!!scan.value && !terminal.has(scan.value.status)))
const finishingScan = computed(() => scan.value?.status === 'authorizing' || scan.value?.status === 'releasing')
const scanMessage = computed(() => scanStarting.value ? '正在申请扫码' : scan.value ? messages[scan.value.status] : '')
const scanLabel = computed(() => activeLoginTab.value === 'wx' ? '微信扫码登录' : 'QQ扫码登录')
const scanImageLabel = computed(() => activeLoginTab.value === 'wx' ? '微信登录二维码' : 'QQ登录二维码')
const waitSeconds = ref(0)
const otherChannel = computed(() => {
  const task = scan.value
  if (activeLoginTab.value !== 'wx' || task?.status !== 'failed' || !task.errorType?.startsWith('wx_'))
    return
  return wxChannels.value.find(c => c.id !== wxChannel.value && canUse(c) && c.canRefresh)
})
let startedAt = 0
let scanVersion = 0
let dialogVersion = 0
let pollTimer: ReturnType<typeof setTimeout> | undefined
let lastRequest: { id: string, intent: string } | undefined

let pollFailureSince = 0

async function loadLoginSettings() {
  // 重登时直接选中原平台，仅在用户点击后申请二维码。
  if (await load() && !loading.value && !form.code && props.editData && availablePlatforms.value[editPlatform.value])
    activeLoginTab.value = editPlatform.value
}

function cancelable(task: ScanTask) {
  return !terminal.has(task.status) && task.status !== 'authorizing' && task.status !== 'releasing'
}

function readTask(value: ScanTask | undefined, id?: string) {
  if (!value?.id || (id && value.id !== id) || !Object.prototype.hasOwnProperty.call(messages, value.status))
    throw new Error('未收到扫码状态，请稍后重试')
  return value
}

async function submitManual() {
  if (loading.value)
    return
  const version = dialogVersion
  errorMessage.value = ''
  const name = form.name.trim()
  if (!name) {
    errorMessage.value = '请输入账号备注'
    return
  }
  let code = form.code.trim()
  if (!code) {
    errorMessage.value = '请输入 Code'
    return
  }
  loading.value = true
  try {
    const match = code.match(/[?&]code=([^&]+)/i)
    if (match?.[1])
      code = decodeURIComponent(match[1]).trim()
    const response = await api.post('/api/accounts', {
      name,
      code,
      platform: props.editData ? editPlatform.value : form.platform,
      loginType: 'manual',
      ...(props.editData?.id ? { id: props.editData.id } : {}),
    }, { skipErrorToast: true } as any)
    if (version !== dialogVersion)
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data))
    emit('saved')
    close()
  }
  catch (error) {
    if (version === dialogVersion)
      errorMessage.value = getApiErrorMessage(error, '保存账号失败')
  }
  finally {
    if (version === dialogVersion)
      loading.value = false
  }
}

function cancelScan(id: string) {
  return api.delete(`${taskPath}/${id}`, { skipErrorToast: true } as any).catch(() => undefined)
}

function resetScan() {
  scanVersion++
  clearTimeout(pollTimer)
  const previous = scan.value
  scan.value = null
  scanStarting.value = false
  scanError.value = ''
  lastRequest = undefined
  pollFailureSince = 0
  if (previous && cancelable(previous))
    void cancelScan(previous.id)
}

function applyTask(task: ScanTask, version: number) {
  pollFailureSince = 0
  scan.value = task
  waitSeconds.value = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  scanError.value = task.error || ''
  if (task.status === 'completed') {
    emit('saved')
    close()
  }
  else if (!terminal.has(task.status)) {
    pollTimer = setTimeout(() => void pollScan(task.id, version), 1200)
  }
}

async function pollScan(id: string, version: number) {
  try {
    const response = await api.get(`${taskPath}/${id}`, { skipErrorToast: true } as any)
    if (version === scanVersion)
      applyTask(readTask(response.data?.data, id), version)
  }
  catch (error: any) {
    if (version !== scanVersion)
      return
    const transient = !error.response || error.response.status === 429 || error.response.status >= 500
    pollFailureSince ||= Date.now()
    if (transient && Date.now() - pollFailureSince < 30000) {
      scanError.value = '正在恢复连接，请勿重复扫码'
      pollTimer = setTimeout(() => void pollScan(id, version), 3000)
    }
    else {
      const submitted = finishingScan.value || scan.value?.status === 'scanned'
      if (transient && !submitted)
        void cancelScan(id)
      scan.value = { id, status: 'failed' }
      scanError.value = submitted
        ? '未收到保存结果，请先关闭并在账号列表中核对'
        : transient ? '扫码连接中断，请重新获取二维码' : getApiErrorMessage(error, '扫码任务已失效')
    }
  }
}

function useOtherChannel() {
  const next = otherChannel.value
  if (!next || scanInProgress.value)
    return
  wxChannel.value = next.id
  void startScan()
}

async function startScan() {
  const platform = activeLoginTab.value
  if (platform === 'code' || !availablePlatforms.value[platform] || scanInProgress.value || (platform === 'wx' && !canStartWx.value))
    return
  const name = form.name.trim()
  const accountId = props.editData?.id === undefined ? undefined : String(props.editData.id)
  const intent = JSON.stringify([platform, accountId, name, platform === 'wx' ? wxChannel.value : ''])
  if (scan.value || lastRequest?.intent !== intent) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
    lastRequest = { id, intent }
  }
  const version = ++scanVersion
  scan.value = null
  scanError.value = ''
  waitSeconds.value = 0
  startedAt = Date.now()
  scanStarting.value = true
  try {
    const response = await api.post(taskPath, { platform, accountId, name, requestId: lastRequest!.id, ...(platform === 'wx' ? { channel: wxChannel.value } : {}) }, { skipErrorToast: true } as any)
    const task = readTask(response.data?.data)
    if (version !== scanVersion) {
      if (cancelable(task))
        void cancelScan(task.id)
      return
    }
    applyTask(task, version)
  }
  catch (error) {
    if (version === scanVersion)
      scanError.value = getApiErrorMessage(error, '无法提交扫码，请重试')
  }
  finally {
    if (version === scanVersion)
      scanStarting.value = false
  }
}

function close() {
  resetScan()
  emit('close')
}

watch([() => props.show, () => props.editData?.id], ([show]) => {
  dialogVersion++
  loading.value = false
  resetScan()
  clear()
  form.code = ''
  if (show) {
    errorMessage.value = ''
    activeLoginTab.value = 'code'
    form.name = props.editData?.name || ''
    form.platform = editPlatform.value
    void loadLoginSettings()
  }
}, { immediate: true })

watch([activeLoginTab, wxChannel], ([tab]) => {
  errorMessage.value = ''
  resetScan()
  if (tab === 'wx')
    void loadChannels()
}, { flush: 'sync' })
onBeforeUnmount(() => {
  dialogVersion++
  clear()
  resetScan()
})
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading"
    :close-on-esc="!loading"
    @update:show="value => !value && close()"
  >
    <NCard
      class="account-modal-card"
      :title="editData ? '重新登录' : '添加账号'"
      :bordered="false"
      :closable="!loading"
      @close="close"
    >
      <div class="account-modal-content dialog-scroll overflow-y-auto">
        <!-- 错误信息 -->
        <div v-if="errorMessage" class="mb-4 rounded-xl p-3 text-sm" style="background: rgba(239, 68, 68, 0.1); color: #ef4444">
          {{ errorMessage }}
        </div>

        <div v-if="settings === 'loading'" class="login-hint" role="status">正在读取扫码方式…</div>
        <div v-else-if="settings === 'error'" class="login-hint" role="alert">
          暂时无法读取扫码方式
          <button type="button" @click="loadLoginSettings">重试</button>
        </div>
        <div v-else-if="availablePlatforms.qq || availablePlatforms.wx" class="login-methods" role="group" aria-label="登录方式">
          <button v-if="availablePlatforms.qq" type="button" :disabled="loading || finishingScan" :aria-pressed="activeLoginTab === 'qq'" @click="activeLoginTab = 'qq'">QQ 扫码</button>
          <button v-if="availablePlatforms.wx" type="button" :disabled="loading || finishingScan" :aria-pressed="activeLoginTab === 'wx'" @click="activeLoginTab = 'wx'">微信扫码</button>
          <button type="button" :disabled="loading || finishingScan" :aria-pressed="activeLoginTab === 'code'" @click="activeLoginTab = 'code'">输入 Code</button>
        </div>

        <div v-if="activeLoginTab === 'code'" class="space-y-4">
          <BaseInput
            v-if="!editData"
            v-model="form.name"
            label="账号备注（必填）"
            placeholder="请输入账号备注"
            class="farm-input"
          />

          <BaseTextarea
            v-model="form.code"
            label="Code"
            placeholder="请输入登录 Code"
            :rows="3"
            class="farm-input"
          />

          <NRadioGroup v-if="!editData" v-model:value="form.platform" name="account-platform">
            <div class="flex gap-5">
              <NRadio value="qq">
                QQ 小程序
              </NRadio>
              <NRadio value="wx">
                微信小程序
              </NRadio>
            </div>
          </NRadioGroup>

          <div class="flex justify-end gap-2 pt-4">
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
            <BaseButton variant="primary" :loading="loading" @click="submitManual">
              {{ editData ? '保存' : '添加' }}
            </BaseButton>
          </div>
        </div>
        <div v-else class="space-y-4" role="group" :aria-label="scanLabel">
          <div v-if="activeLoginTab === 'wx' && channelState === 'loading'" class="login-hint" role="status">正在读取微信渠道…</div>
          <div v-else-if="activeLoginTab === 'wx' && channelState === 'error' && !scanInProgress" class="login-hint" role="alert">
            渠道列表暂不可用，可以先试用应用宝
            <button type="button" @click="loadChannels">重试</button>
          </div>
          <div v-else-if="activeLoginTab === 'wx' && !canStartWx" class="login-hint" role="status">暂无适用于此账号的扫码渠道，可改用 Code 登录。</div>
          <label v-if="activeLoginTab === 'wx' && wxChannels.length" class="block text-sm">
            <span class="mb-1 block">微信扫码渠道</span>
            <select v-model="wxChannel" class="w-full rounded-lg border bg-transparent p-2" :disabled="scanInProgress">
              <option v-for="channel in wxChannels" :key="channel.id" :value="channel.id" :disabled="!canUse(channel)">
                {{ channel.label }}{{ channel.canRefresh ? ' · 支持续期' : ' · 掉线需重新扫码' }}
              </option>
            </select>
            <span v-if="wxChannel === 'ldplayer'" class="mt-2 block text-xs leading-relaxed text-amber-600 dark:text-amber-400">
              将通过雷电模拟器获取一次性授权。此渠道仅支持新建账号，无法自动续期。
            </span>
          </label>
          <BaseInput
            v-model="form.name"
            label="账号备注（可留空）"
            :placeholder="editData ? '留空时保留原备注' : '留空时使用账号昵称'"
            :maxlength="120"
            :disabled="scanInProgress"
            class="farm-input"
          />
          <p v-if="activeLoginTab === 'wx'" class="text-xs leading-5 text-gray-500 dark:text-gray-400">
            可续期授权会加密保存，用于恢复托管。授权失效后需要重新扫码。
          </p>
          <div v-if="scan || scanStarting || scanError" class="scan-status flex flex-col items-center justify-center gap-3">
            <div v-if="scan?.status === 'waiting_scan' && scan.qrImage" class="scan-qr">
              <img :src="scan.qrImage" :alt="scanImageLabel" class="h-52 w-52">
            </div>
            <span v-else-if="scan?.status === 'scanned'" aria-hidden="true" class="i-carbon-checkmark-filled text-3xl text-green-600" />
            <span v-else-if="scanInProgress" aria-hidden="true" class="i-carbon-circle-dash animate-spin text-2xl" />
            <p v-if="scanMessage" role="status" class="text-center text-sm">
              {{ scanMessage }}
            </p>
            <p v-if="waitSeconds >= 5 && (scan?.status === 'queued' || scan?.status === 'creating')" class="text-center text-xs" style="color: var(--ui-muted)">
              已等待 {{ waitSeconds }} 秒，二维码会自动显示
            </p>
            <p v-if="scanError" role="alert" class="text-center text-sm text-red-500">
              {{ scanError }}
            </p>
            <BaseButton v-if="otherChannel" variant="secondary" @click="useOtherChannel">
              改用{{ otherChannel.label }}获取二维码
            </BaseButton>
          </div>
          <div class="flex justify-end gap-2">
            <BaseButton variant="outline" @click="close">
              {{ finishingScan ? '关闭' : '取消' }}
            </BaseButton>
            <BaseButton v-if="!scanInProgress" variant="primary" :disabled="activeLoginTab === 'wx' && !canStartWx" @click="startScan">
              {{ scan || scanError ? '重新获取二维码' : '获取二维码' }}
            </BaseButton>
          </div>
        </div>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.account-modal-card {
  width: min(448px, calc(100vw - 32px));
}

.account-modal-content {
  max-height: calc(90vh - 100px);
  max-height: calc(93dvh - 100px);
  overscroll-behavior: contain;
}
.login-methods {
  display: flex;
  gap: 3px;
  padding: 3px;
  border-radius: 12px;
  margin-bottom: 20px;
  background: var(--ui-border);
}
.login-methods button {
  flex: 1;
  min-height: 40px;
  border-radius: 9px;
  font-size: 14px;
  color: var(--ui-ink);
}
.login-methods button[aria-pressed=true] {
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
  font-weight: 600;
}
.login-hint { color: var(--ui-muted); margin-bottom: 12px; }
.login-hint button { color: var(--ui-primary); min-height: 44px; padding: 0 8px; }
.scan-status { padding: 10px 0; color: var(--ui-ink); }
.scan-qr { padding: 12px; background: #fff; color-scheme: light; border-radius: 12px; }
.scan-status img { max-width: 100%; height: auto; aspect-ratio: 1; }
select { min-height: 44px; color: var(--ui-ink); border-color: var(--ui-border); }
select option { background: var(--ui-surface-solid); }
</style>
