import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './helpers/source.mjs'

const { PERSONAL_PRESETS, resolveMode, themeScope } = loadSource('utils/personal-theme')
const { deriveBrandPalette, contrastRatio } = loadSource('utils/brand-color')

test('个人主题区分管理员、同名租户与访客，未知模式跟随系统', () => {
  const user = { id: '1', username: 'guest', role: 'tenant' }
  assert.equal(new Set([
    themeScope(user),
    themeScope({ ...user, id: '2' }),
    themeScope({ ...user, role: 'owner' }),
    themeScope({ ...user, id: undefined }),
    themeScope(null),
  ]).size, 5)
  assert.deepEqual(['dark', 'light', 'system', 'invalid'].map(resolveMode), ['dark', 'light', 'system', 'system'])
})

test('八套个人主题在明暗模式下均保留按钮对比度', () => {
  assert.equal(new Set(PERSONAL_PRESETS.map(item => item.id)).size, 8)
  for (const { color } of PERSONAL_PRESETS) {
    for (const dark of [false, true]) {
      const palette = deriveBrandPalette(color, dark)
      assert.ok(contrastRatio(palette.onFill, palette.fill) >= 4.5)
    }
  }
})
