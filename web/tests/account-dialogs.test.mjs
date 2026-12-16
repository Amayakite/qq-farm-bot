import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { effectScope, ref } from 'vue'
import { loadSource } from './helpers/source.mjs'

const { createAccountDialogs } = loadSource('composables/useAccountDialogs')

function panel(t, initialId = 'one') {
  const scope = effectScope()
  t.after(() => scope.stop())
  const selected = ref(initialId)
  const user = ref({ id: 'tenant-a' })
  const dialogs = scope.run(() => createAccountDialogs(() => selected.value, () => user.value.id))
  return { selected, user, dialogs }
}

test('a connection alert cannot replace a scan in progress, including for a nonselected account', (t) => {
  const { dialogs } = panel(t)
  const target = { id: 'two', name: 'Game 2', platform: 'wx' }
  dialogs.pickAccount()
  dialogs.editAccount(target)
  target.name = 'renamed while scanning'
  dialogs.editAccount({ id: 'one', name: 'Game 1' })
  dialogs.pickAccount()
  assert.equal(dialogs.pickerOpen.value, false)
  assert.equal(dialogs.editorOpen.value, true)
  assert.deepEqual(dialogs.editing.value, { id: 'two', name: 'Game 2', platform: 'wx' })
  dialogs.closeEditor()
  dialogs.editAccount()
  assert.equal(dialogs.editorOpen.value, true)
  assert.equal(dialogs.editing.value, null)
})

test('switching accounts closes the previous editor synchronously and clears its target', (t) => {
  const { selected, dialogs } = panel(t)
  dialogs.editAccount({ id: 'one', name: 'Game 1' })
  selected.value = 'one'
  assert.equal(dialogs.editorOpen.value, true)
  selected.value = 'two'
  assert.equal(dialogs.editorOpen.value, false)
  assert.equal(dialogs.editing.value, null)
  dialogs.editAccount()
  selected.value = ''
  assert.equal(dialogs.editorOpen.value, false)
})

test('a tenant change clears the editor even when the account id stays the same', (t) => {
  const { dialogs, user } = panel(t)
  dialogs.editAccount({ id: 'one', name: 'Game 1' })
  user.value = { id: 'tenant-a' }
  assert.equal(dialogs.editorOpen.value, true)
  user.value = { id: 'tenant-b' }
  assert.equal(dialogs.editorOpen.value, false)
  assert.equal(dialogs.editing.value, null)
})

test('a remark, a scan and the picker are exclusive within a panel and independent between panels', (t) => {
  const a = panel(t)
  const b = panel(t)
  a.dialogs.pickAccount()
  a.dialogs.editRemark({ id: 'one', name: 'Game 1' })
  a.dialogs.editAccount()
  b.dialogs.editAccount()
  assert.equal(a.dialogs.pickerOpen.value, false)
  assert.equal(a.dialogs.editorOpen.value, false)
  assert.equal(a.dialogs.remark.value.id, 'one')
  a.selected.value = 'two'
  assert.equal(a.dialogs.remark.value, null)
  assert.equal(b.dialogs.editorOpen.value, true)
})
