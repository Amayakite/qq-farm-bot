import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, disposePinia } from 'pinia'
import { reactive, ref } from 'vue'
import { loadSource } from './helpers/source.mjs'

function setup(t) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const user = reactive({ token: 'first' })
  const requests = []
  const api = {
    get: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    delete: async () => ({ data: { ok: true } }),
  }
  const { useAccountStore } = loadSource('stores/account', {
    '@/api': { __esModule: true, default: api },
    './user': { useUserStore: () => user },
    '@vueuse/core': { useStorage: (_key, fallback) => ref(fallback) },
  })
  const store = useAccountStore(pinia)
  store.accounts = [{ id: 'a' }, { id: 'b' }]
  store.currentAccountId = 'b'
  store.logs = [{ msg: 'old' }]
  return { store, user, requests }
}

const accounts = rows => ({ data: { ok: true, data: { accounts: rows } } })

test('列表请求临时失败或格式异常时保持扫码所用的选中账号，确认空列表时清空', async (t) => {
  const { store, requests } = setup(t)
  for (const item of [accounts(null), accounts({}), accounts([null]), { data: { ok: false } }, null, 503]) {
    const request = store.fetchAccounts()
    const pending = requests.shift()
    if (typeof item === 'number')
      pending.reject({ response: { status: item } })
    else if (!item)
      pending.reject(new Error('timeout'))
    else
      pending.resolve(item)
    await request
    assert.equal(store.currentAccountId, 'b')
    assert.equal(store.accounts.length, 2)
    assert.equal(store.loading, false)
  }
  const request = store.fetchAccounts()
  requests[0].resolve(accounts([]))
  await request
  assert.equal(store.currentAccountId, '')
  assert.equal(store.accounts.length, 0)
})

test('切换登录用户后丢弃旧列表和日志，迟到的请求不能覆盖新数据', async (t) => {
  const { store, user, requests } = setup(t)
  const previous = [store.fetchAccounts(), store.fetchLogs()]
  user.token = 'second'
  assert.equal(store.currentAccountId, '')
  assert.equal(store.logs.length, 0)
  assert.equal(store.accounts.length, 0)
  assert.equal(store.loading, false)
  const current = store.fetchAccounts()
  requests[0].resolve(accounts([{ id: 'first' }]))
  requests[1].resolve({ data: [{ msg: 'old' }] })
  await Promise.all(previous)
  assert.equal(store.loading, true)
  assert.equal(store.logs.length, 0)
  assert.equal(store.accounts.length, 0)
  requests[2].resolve(accounts([{ id: 42 }]))
  await current
  assert.equal(store.currentAccountId, '42')
  const denied = store.fetchAccounts()
  requests[3].reject({ response: { status: 403 } })
  await denied
  assert.equal(store.accounts.length, 0)
  assert.equal(store.currentAccountId, '')
})

test('删除成功后即使刷新超时也不恢复旧账号', async (t) => {
  const { store, requests } = setup(t)
  const request = store.deleteAccount('b')
  await new Promise(resolve => setImmediate(resolve))
  requests[0].reject(new Error('timeout'))
  await request
  assert.equal(store.currentAccountId, 'a')
  assert.equal(store.accounts.length, 1)
})
