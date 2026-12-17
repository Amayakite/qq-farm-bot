import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { legacyColor } from '../postcss.config.mjs'

test('旧浏览器的实色、主题变量和渐变都有可用值', () => {
  assert.equal(legacyColor('color-mix(in srgb, #abc 25%, transparent)', 'background'), 'rgba(170, 187, 204, 0.25)')
  assert.equal(legacyColor('color-mix(in srgb, var(--ui-primary) 15%, transparent)', 'background'), 'var(--ui-primary-soft)')
  assert.equal(legacyColor('color-mix(in srgb, var(--tile-accent, var(--ui-primary)) 40%, var(--ui-border))', 'border'), 'var(--ui-border)')
  assert.equal(legacyColor('color-mix(in srgb, var(--ui-bg) 96%, transparent)', '--chrome-bg'), 'var(--ui-bg)')
})

test('全部面板的混色声明都能降级，不把混色留在内联样式里', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url))
  let count = 0
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(vue|css|ts)$/.test(file))
      continue
    const src = readFileSync(join(root, file), 'utf8')
    for (const line of src.split('\n').filter(l => l.includes('color-mix('))) {
      assert.doesNotMatch(line, /style=["']/, file)
      assert.doesNotMatch(legacyColor(line, 'background'), /color-mix\(/, file + ' ' + line)
      count++
    }
  }
  assert.ok(count > 100)
})
