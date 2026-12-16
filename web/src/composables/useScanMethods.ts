import { computed, ref } from 'vue'

type Platform = 'qq' | 'wx'
type Channel = { id: string, label: string, available: boolean, canRefresh: boolean }
type Request = (path: string) => Promise<unknown>

export function useScanMethods(request: Request, editing: () => Platform | undefined) {
  const methods = ref({ qq: false, wx: false })
  const settings = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const channels = ref<Channel[]>([])
  const channel = ref('appstore')
  const channelState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const available = computed(() => ({
    qq: methods.value.qq && editing() !== 'wx',
    wx: methods.value.wx && editing() !== 'qq',
  }))
  const canUse = (c: Channel) => c.available && (!editing() || c.canRefresh)
  // 列表请求短暂失败时仍可走默认渠道，实际可用性由创建任务的服务端核验。
  const canStartWx = computed(() => channelState.value === 'error'
    || (channelState.value === 'ready' && channels.value.some(c => c.id === channel.value && canUse(c))))
  let generation = 0

  function clear() {
    generation++
    methods.value = { qq: false, wx: false }
    channels.value = []
    channel.value = 'appstore'
    settings.value = channelState.value = 'idle'
  }

  async function load() {
    clear()
    const epoch = generation
    settings.value = 'loading'
    try {
      const config = await request('/api/settings/login-config') as { qqQrLogin?: boolean, wechatQrLogin?: boolean } | null
      if (epoch !== generation)
        return false
      if (!config || (config.wechatQrLogin == null && config.qqQrLogin == null))
        throw new Error('未能读取扫码设置')
      methods.value = { qq: config.qqQrLogin === true, wx: config.wechatQrLogin === true }
      settings.value = 'ready'
      return true
    }
    catch {
      if (epoch === generation)
        settings.value = 'error'
      return false
    }
  }

  async function loadChannels() {
    if (!available.value.wx || channelState.value === 'loading' || channelState.value === 'ready')
      return
    const epoch = generation
    channelState.value = 'loading'
    try {
      const list = await request('/api/account-scan/wx-channels')
      if (epoch !== generation)
        return
      if (!Array.isArray(list))
        throw new TypeError('未能读取微信渠道')
      channels.value = list.filter(c => c && typeof c.id === 'string')
      channel.value = channels.value.find(c => c.id === channel.value && canUse(c))?.id
        || channels.value.find(canUse)?.id || ''
      channelState.value = 'ready'
    }
    catch {
      if (epoch === generation)
        channelState.value = 'error'
    }
  }

  return { settings, available, channel, channels, channelState, canStartWx, canUse, load, loadChannels, clear }
}
