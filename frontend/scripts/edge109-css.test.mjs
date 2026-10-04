import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import tailwind from '@tailwindcss/postcss'
import edge109Css, { semanticOpacityFallback, transformCssForEdge109 } from './edge109-postcss.mjs'

function modernColorGuard(declaration) {
  for (let parent = declaration.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && /(?:lab|color-mix)\(/.test(parent.params)) return true
  }
  return false
}

test('transparent mixes preserve semantic tokens and exact alpha for both themes', () => {
  assert.equal(semanticOpacityFallback('color-mix(in oklab, hsl(var(--primary)) 20%, transparent)'), 'hsl(var(--primary) / 0.2)')
  assert.equal(semanticOpacityFallback('color-mix(in oklab, hsl(var(--primary) / 1) 5%, transparent)'), 'hsl(var(--primary) / 0.05)')
  assert.equal(semanticOpacityFallback('color-mix(in oklab, hsl(var(--primary) / .5) 20%, transparent)'), 'hsl(var(--primary) / 0.1)')
  assert.equal(semanticOpacityFallback('color-mix(in oklab, hsl(var(--primary)) 20%, white)'), null)
})

test('lowers nested Tailwind supports without losing hover specificity or opacity', () => {
  const root = postcss.parse(transformCssForEdge109(`
    .background { background: hsl(var(--primary) / 1); }
    .background:hover {
      background: hsl(var(--primary) / 1);
      @supports (color: color-mix(in lab, red, red)) {
        background: color-mix(in oklab, hsl(var(--primary) / 1) 20%, transparent);
      }
    }
  `))
  const hover = []
  root.walkDecls('background', (declaration) => {
    if (declaration.parent.selector === '.background:hover' && !modernColorGuard(declaration)) hover.push(declaration.value)
  })
  assert.equal(hover.at(-1), 'hsl(var(--primary) / .2)')
  root.walkRules((rule) => assert.doesNotMatch(rule.selector, /(^|[^\\])&/))
})

test('actual Tailwind pipeline lowers palette and gradients while retaining focus/ring initial values', async () => {
  const indexCss = await fs.readFile(new URL('../src/index.css', import.meta.url), 'utf8')
  const fixture = `${indexCss}\n@source inline("bg-primary/10 ring-primary/30 bg-red-500/20 bg-linear-to-r from-red-500 to-blue-500 focus:ring-2 shadow-md translate-x-1");`
  const result = await postcss([tailwind({ optimize: false, base: fileURLToPath(new URL('../', import.meta.url)) }), edge109Css()]).process(fixture, {
    from: fileURLToPath(new URL('../src/index.css', import.meta.url)),
  })
  const root = postcss.parse(result.css)
  const opacityDeclarations = []
  const themeColors = []
  root.walkDecls((declaration) => {
    if (modernColorGuard(declaration)) return
    assert.doesNotMatch(declaration.value, /\b(?:oklch|oklab|lab|lch|color-mix)\(/, `${declaration.prop}: ${declaration.value}`)
    if (declaration.parent.selector?.includes('.bg-primary\\/10')) opacityDeclarations.push(declaration.value)
    if (declaration.prop === '--color-red-500') themeColors.push(declaration.value)
    if (declaration.prop === '--tw-gradient-position') assert.doesNotMatch(declaration.value, /\bin\s+oklab\b/)
  })
  assert.ok(opacityDeclarations.some((value) => /hsl\(var\(--primary\)\s*\/\s*\.1\)/.test(value)))
  assert.ok(themeColors.length > 0)
  let ringOffsetDefault
  root.walkAtRules('property', (rule) => {
    if (rule.params === '--tw-ring-offset-width') rule.walkDecls('initial-value', (declaration) => { ringOffsetDefault = declaration.value })
  })
  assert.equal(Number.parseFloat(ringOffsetDefault), 0)
})
