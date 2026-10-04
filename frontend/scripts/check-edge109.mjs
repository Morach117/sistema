import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import postcss from 'postcss'
import { transformSync } from 'rolldown/utils'

const directory = path.resolve(process.argv[2] || 'dist', 'assets')
const files = await fs.readdir(directory)
let cssFiles = 0
let jsFiles = 0
let guardedModernDeclarations = 0
const newerApis = /\.(?:toSorted|toReversed|toSpliced|withResolvers)\s*\(|\b(?:Object|Map)\.groupBy\s*\(|\bAbortSignal\.any\s*\(|\bURL\.canParse\s*\(|\bArray\.fromAsync\s*\(/

function hasModernGuard(declaration) {
  for (let parent = declaration.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && /(?:lab|color-mix)\(/.test(parent.params)) return true
  }
  return false
}

for (const file of files) {
  const source = await fs.readFile(path.join(directory, file), 'utf8')
  if (file.endsWith('.css')) {
    cssFiles += 1
    const root = postcss.parse(source)
    root.walkRules((rule) => assert.doesNotMatch(rule.selector, /(^|[^\\])&/, `Nesting in ${file}: ${rule.selector}`))
    root.walkDecls((declaration) => {
      if (/\b(?:oklch|oklab|lab|lch|color-mix)\(|\bcolor\(display-p3|\b(?:rgb|hsl)a?\(from\b/.test(declaration.value)) {
        assert.ok(hasModernGuard(declaration), `Unsupported unguarded CSS in ${file}: ${declaration.toString()}`)
        guardedModernDeclarations += 1
      }
      if (declaration.prop === '--tw-gradient-position') assert.doesNotMatch(declaration.value, /\bin\s+oklab\b/)
    })
  } else if (file.endsWith('.js')) {
    jsFiles += 1
    assert.doesNotMatch(source, newerApis, `Newer runtime API in ${file} needs a compatibility review`)
    const parsed = transformSync(file, source, { target: 'chrome109', sourceType: 'module' })
    assert.equal(parsed.errors.length, 0, `JavaScript target errors in ${file}: ${JSON.stringify(parsed.errors)}`)
    const modern = transformSync(file, source, { target: 'esnext', sourceType: 'module' })
    assert.equal(parsed.code, modern.code, `JavaScript syntax in ${file} still needs lowering for Edge 109`)
  }
}
assert.ok(cssFiles > 0 && jsFiles > 0, 'Build assets missing')
console.log(`Edge 109 preflight: ${cssFiles} CSS assets and ${jsFiles} JS chunks checked; ${guardedModernDeclarations} modern color declarations protected by @supports.`)
