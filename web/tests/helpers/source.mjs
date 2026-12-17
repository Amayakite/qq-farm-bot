import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ts = require('typescript')

export function loadSource(path, imports = {}, storage) {
  const source = readFileSync(new URL(`../../src/${path}.ts`, import.meta.url), 'utf8')
  return evaluate(source, imports, storage)
}

export function loadComponent(path, imports = {}) {
  const { compileScript, parse } = require('vue/compiler-sfc')
  const filename = `${path}.vue`
  const source = readFileSync(new URL(`../../src/${filename}`, import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename })
  const { content } = compileScript(descriptor, { id: path, inlineTemplate: true })
  return evaluate(content, imports).default
}

function evaluate(source, imports, storage) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', 'localStorage', outputText)(id => imports[id] || require(id), module, module.exports, storage)
  return module.exports
}
