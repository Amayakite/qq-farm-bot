// Safari 16.0/16.1 也会接受包含未知函数的自定义属性，直到 var() 求值才丢弃颜色。
// 在不支持混色的浏览器里单独覆盖，兼容 CSS 变量、渐变、边框和 !important。
const color = String.raw`(var\(--[\w-]+(?:,\s*(?:var\(--[\w-]+\)|#[\da-f]+))?\)|#[\da-f]+|transparent)`
const mix = new RegExp(String.raw`color-mix\(in srgb,\s*${color}\s+([\d.]+)%,\s*${color}(?:\s+([\d.]+)%)?\)`, 'gi')

export function legacyColor(value, prop) {
  return value.replace(mix, (_, left, percent, right, other) => {
    const weight = Number(percent)
    if (right !== 'transparent')
      return weight >= Number(other ?? 100 - weight) ? left : right

    if (/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(left)) {
      const hex = left.length === 4 ? left.slice(1).replace(/./g, '$&$&') : left.slice(1)
      const rgb = hex.match(/../g).map(c => Number.parseInt(c, 16))
      return `rgba(${rgb.join(', ')}, ${weight / 100})`
    }
    if (weight >= 50 || prop === 'color' || prop === 'fill')
      return left
    const theme = left.match(/^var\((--ui-(?:primary|danger|blue|violet|warning))\)$/)
    if (theme)
      return `var(${theme[1]}-soft)`
    if (prop.includes('border') || prop.includes('shadow') || prop === 'outline')
      return 'var(--ui-border)'
    return 'var(--ui-surface-soft)'
  })
}

export default {
  plugins: [{
    postcssPlugin: 'farm-legacy-colors',
    Once(root, { postcss }) {
      const overrides = []
      root.walkRules((rule) => {
        if (!rule.nodes?.some(node => node.type === 'decl' && node.value.includes('color-mix(')))
          return
        const fallback = rule.clone({ nodes: [] })
        for (const decl of rule.nodes) {
          if (decl.type !== 'decl' || !decl.value.includes('color-mix('))
            continue
          const value = legacyColor(decl.value, decl.prop)
          if (!value.includes('color-mix('))
            fallback.append(decl.clone({ value }))
        }
        if (fallback.nodes.length)
          overrides.push([rule, fallback])
      })
      for (const [rule, fallback] of overrides) {
        const guard = postcss.atRule({ name: 'supports', params: 'not (color: color-mix(in srgb, red, blue))' })
        rule.after(guard.append(fallback))
      }
    },
  }],
}
