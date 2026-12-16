import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import { useUserStore } from './user'

export interface HostingStatus {
  phase: 'stopped' | 'suspended' | 'queued' | 'connecting' | 'online' | 'offline' | 'relogin_required'
  runEnabled: boolean
  needsCode: boolean
  issue: { reason: 'login_required' | 'kicked' | 'session_lost' | 'disconnected' | 'worker_failed', at: number } | null
}

export interface Account {
  id: string
  name: string
  nick?: string
  uin?: number
  avatar?: string
  platform?: string
  running?: boolean
  hosting?: HostingStatus
  // Add other fields as discovered
}

const hostingLabels: Record<HostingStatus['phase'], string> = {
  stopped: '已停止',
  suspended: '已暂停',
  queued: '等待恢复',
  connecting: '连接中',
  online: '在线托管',
  offline: '已离线',
  relogin_required: '待重新登录',
}

export function hostingLabel(phase: HostingStatus['phase']): string {
  return hostingLabels[phase]
}

export function hostingEnabled(account: Account): boolean {
  return account.hosting?.runEnabled ?? !!account.running
}

export interface AccountLog {
  time: string
  action: string
  msg: string
  reason?: string
}

export function getPlatformLabel(p?: string) {
  if (p === 'qq')
    return 'QQ'
  if (p === 'wx')
    return '微信'
  return ''
}

export function getPlatformClass(p?: string) {
  if (p === 'qq')
    return 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400'
  if (p === 'wx')
    return 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400'
  return ''
}

export const useAccountStore = defineStore('account', () => {
  const accounts = ref<Account[]>([])
  const currentAccountId = useStorage('current_account_id', '')
  const loading = ref(false)
  const logs = ref<AccountLog[]>([])
  const user = useUserStore()
  let accountsRequestSequence = 0
  let logsRequestSequence = 0

  function forgetAccounts() {
    accountsRequestSequence++
    logsRequestSequence++
    loading.value = false
    accounts.value = []
    logs.value = []
    currentAccountId.value = ''
  }

  watch(() => user.token, forgetAccounts, { flush: 'sync' })

  const currentAccount = computed(() =>
    accounts.value.find(a => String(a.id) === currentAccountId.value),
  )

  async function fetchAccounts() {
    const sequence = ++accountsRequestSequence
    loading.value = true
    try {
      // api interceptor adds x-admin-token
      const res = await api.get('/api/accounts')
      if (sequence !== accountsRequestSequence)
        return
      // 重连时列表请求可能暂时失败。空列表代表确实没有账号，缺少列表则保留本次登录已确认的选择。
      const rows = res.data?.data?.accounts
      if (!res.data?.ok || !Array.isArray(rows) || rows.some(row => !String(row?.id ?? '').trim()))
        return
      accounts.value = rows
      if (!accounts.value.some(a => String(a.id) === currentAccountId.value))
        currentAccountId.value = String(accounts.value[0]?.id ?? '')
    }
    catch (error: any) {
      if (sequence === accountsRequestSequence && [401, 403].includes(error?.response?.status))
        forgetAccounts()
    }
    finally {
      if (sequence === accountsRequestSequence)
        loading.value = false
    }
  }

  function selectAccount(id: string) {
    currentAccountId.value = id
  }

  function setCurrentAccount(acc: Account) {
    selectAccount(acc.id)
  }

  function syncAccountAvatar(id: string, avatar: string) {
    const account = accounts.value.find(item => String(item.id) === String(id))
    if (account && avatar) {
      account.avatar = avatar
    }
  }

  async function startAccount(id: string) {
    await api.post(`/api/accounts/${id}/start`)
    await fetchAccounts()
  }

  async function stopAccount(id: string) {
    await api.post(`/api/accounts/${id}/stop`)
    await fetchAccounts()
  }

  async function deleteAccount(id: string) {
    const session = user.token
    const result = await api.delete(`/api/accounts/${id}`)
    if (session !== user.token)
      return
    if (result.data?.ok) {
      accounts.value = accounts.value.filter(account => String(account.id) !== id)
      if (currentAccountId.value === id)
        currentAccountId.value = String(accounts.value[0]?.id ?? '')
    }
    await fetchAccounts()
  }

  async function fetchLogs() {
    const sequence = ++logsRequestSequence
    try {
      const res = await api.get('/api/account-logs?limit=100')
      if (sequence === logsRequestSequence && Array.isArray(res.data)) {
        logs.value = res.data
      }
    }
    catch (error: any) {
      if (sequence === logsRequestSequence && [401, 403].includes(error?.response?.status))
        logs.value = []
    }
  }

  async function addAccount(payload: any) {
    try {
      await api.post('/api/accounts', payload)
      await fetchAccounts()
    }
    catch (e) {
      console.error('添加账号失败', e)
      throw e
    }
  }

  async function updateAccount(id: string, payload: any) {
    try {
      // core uses POST /api/accounts for both add and update (if id is present)
      await api.post('/api/accounts', { ...payload, id })
      await fetchAccounts()
    }
    catch (e) {
      console.error('更新账号失败', e)
      throw e
    }
  }

  return {
    accounts,
    currentAccountId,
    currentAccount,
    loading,
    logs,
    fetchAccounts,
    selectAccount,
    startAccount,
    stopAccount,
    deleteAccount,
    fetchLogs,
    addAccount,
    updateAccount,
    setCurrentAccount,
    syncAccountAvatar,
  }
})
