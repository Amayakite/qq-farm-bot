import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './helpers/source.mjs'

const { useScanMethods } = loadSource('composables/useScanMethods')
const config = { qqQrLogin: true, wechatQrLogin: true }
const once = { id: 'ldplayer', label: '渠道 A', available: true, canRefresh: false }
const renewable = { id: 'gameassist', label: '渠道 B', available: true, canRefresh: true }
const login = '/api/settings/login-config'

test('QQ 可用性不依赖微信列表，关闭后旧渠道响应失效', async () => {
  let resolve
  const requests = []
  const panel = useScanMethods(async (url) => {
    requests.push(url)
    return url === login ? config : new Promise((done) => { resolve = done })
  }, () => undefined)
  assert.equal(await panel.load(), true)
  assert.deepEqual(requests, [login])
  const pending = panel.loadChannels()
  assert.equal(panel.available.value.qq, true)
  panel.clear()
  await panel.load()
  resolve([renewable])
  await pending
  assert.equal(panel.channelState.value, 'idle')
  assert.deepEqual(panel.channels.value, [])
})

test('重登排除一次性渠道，首选渠道不可用时选可续期渠道，全部关闭时不提交', async () => {
  let list = [once, { ...renewable, id: 'appstore', available: false }, renewable]
  const panel = useScanMethods(async url => url === login ? config : list, () => 'wx')
  await panel.load()
  assert.equal(panel.available.value.qq, false)
  await panel.loadChannels()
  assert.equal(panel.channel.value, 'gameassist')
  assert.equal(panel.canStartWx.value, true)
  list = [once]
  await panel.load()
  await panel.loadChannels()
  assert.equal(panel.canStartWx.value, false)
})

test('失败后可单独重载设置，微信渠道临时不可读仍有默认选项，不能覆盖管理员开关', async () => {
  let data = null
  const panel = useScanMethods(async url => url === login ? data : undefined, () => undefined)
  assert.equal(await panel.load(), false)
  assert.equal(panel.settings.value, 'error')
  data = config
  await panel.load()
  await panel.loadChannels()
  assert.equal(panel.channelState.value, 'error')
  assert.equal(panel.channel.value, 'appstore')
  assert.equal(panel.canStartWx.value, true)
  data = { qqQrLogin: true, wechatQrLogin: false }
  await panel.load()
  await panel.loadChannels()
  assert.equal(panel.canStartWx.value, false)
  assert.equal(panel.available.value.wx, false)
})
