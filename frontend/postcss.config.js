import tailwind from '@tailwindcss/postcss'
import autoprefixer from 'autoprefixer'
import edge109Css from './scripts/edge109-postcss.mjs'

export default {
  plugins: [tailwind({ optimize: false }), autoprefixer(), edge109Css()],
}
