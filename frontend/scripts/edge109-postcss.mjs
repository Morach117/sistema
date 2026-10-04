import postcss from 'postcss'
import valueParser from 'postcss-value-parser'
import { Features, transform } from 'lightningcss'

export const EDGE109_TARGETS = { chrome: 109 << 16, edge: 109 << 16 }

const meaningful = (nodes) => nodes.filter((node) => node.type !== 'space' && node.type !== 'comment')

function splitArguments(nodes, separator) {
  const groups = [[]]
  for (const node of nodes) {
    if (node.type === 'div' && node.value === separator) groups.push([])
    else groups[groups.length - 1].push(node)
  }
  return groups
}

function numericAlpha(value) {
  if (/^[\d.]+%$/.test(value)) return Number.parseFloat(value) / 100
  if (/^[\d.]+$/.test(value)) return Number(value)
  return null
}

// Tailwind's opacity fallback for a dynamic HSL token is otherwise fully opaque.
// Mixing the same color with transparent changes alpha only, so this conversion
// keeps light/dark custom properties live without resolving their values at build time.
export function semanticOpacityFallback(value) {
  const parsed = valueParser(value)
  let changed = false
  parsed.walk((node) => {
    if (node.type !== 'function' || node.value !== 'color-mix') return
    const groups = splitArguments(node.nodes, ',').map(meaningful)
    if (groups.length !== 3 || valueParser.stringify(groups[2]).toLowerCase() !== 'transparent') return
    const [color, weight] = groups[1]
    if (groups[1].length !== 2 || color?.type !== 'function' || color.value !== 'hsl') return
    if (!valueParser.stringify(color.nodes).includes('var(')) return

    const components = splitArguments(color.nodes, '/')
    if (components.length > 2) return
    const originalAlpha = components[1] ? valueParser.stringify(components[1]).trim() : '1'
    const weightValue = valueParser.stringify(weight).trim()
    const existingNumber = numericAlpha(originalAlpha)
    const weightNumber = numericAlpha(weightValue)
    let alpha
    if (existingNumber !== null && weightNumber !== null) alpha = String(Number((existingNumber * weightNumber).toFixed(6)))
    else if (existingNumber !== null) alpha = existingNumber === 1 ? weightValue : `calc(${weightValue} * ${existingNumber})`
    else if (weightNumber !== null) alpha = weightNumber === 1 ? originalAlpha : `calc(${originalAlpha} * ${weightNumber})`
    else return

    const replacement = valueParser(`hsl(${valueParser.stringify(components[0]).trim()} / ${alpha})`).nodes[0]
    Object.assign(node, replacement)
    changed = true
  }, true)
  const fallback = parsed.toString()
  return changed && !fallback.includes('color-mix(') ? fallback : null
}

function addSemanticFallbacks(root) {
  const blocks = []
  root.walkAtRules('supports', (block) => {
    if (block.params.includes('color-mix(')) blocks.push(block)
  })
  for (const block of blocks) {
    block.walkDecls((declaration) => {
      const fallback = semanticOpacityFallback(declaration.value)
      if (!fallback) return
      let copy = declaration.clone({ value: fallback })
      for (let parent = declaration.parent; parent !== block; parent = parent.parent) {
        copy = parent.clone({ nodes: [copy] })
      }
      block.parent.insertBefore(block, copy)
    })
  }
}

export function transformCssForEdge109(css, filename = 'edge109.css') {
  const root = postcss.parse(css, { from: filename })
  addSemanticFallbacks(root)
  root.walkDecls('--tw-gradient-position', (declaration) => {
    // The direction is interpolated through var(), where a compiler cannot lower
    // the newer gradient interpolation syntax. sRGB retains both endpoints.
    declaration.value = declaration.value.replace(/\s+in\s+(?:oklab|oklch|lab|lch|srgb(?:-linear)?)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?\b/g, '')
  })
  const output = transform({
    filename,
    code: Buffer.from(root.toString()),
    targets: EDGE109_TARGETS,
    include: Features.Nesting | Features.MediaQueries,
    minify: false,
  })
  return output.code.toString()
}

export default function edge109Css() {
  return {
    postcssPlugin: 'papeleria-edge109-css',
    OnceExit(root, { result }) {
      const css = transformCssForEdge109(root.toString(), result.opts.from || 'edge109.css')
      root.removeAll()
      root.append(postcss.parse(css, { from: result.opts.from }).nodes)
    },
  }
}
