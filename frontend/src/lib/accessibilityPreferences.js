const STORAGE_KEY = 'papeleria-accessibility-preferences'
const textSizes = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Grande' },
  { value: 'extra-large', label: 'Muy grande' },
]

function readPreferences() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}')
    return {
      textSize: textSizes.some((option) => option.value === saved.textSize) ? saved.textSize : 'normal',
      highContrast: saved.highContrast === true,
      reduceMotion: saved.reduceMotion === true,
      reduceTransparency: saved.reduceTransparency === true,
    }
  } catch {
    return { textSize: 'normal', highContrast: false, reduceMotion: false, reduceTransparency: false }
  }
}

function applyPreferences(preferences) {
  const root = document.documentElement
  root.dataset.textSize = preferences.textSize
  root.dataset.highContrast = String(preferences.highContrast)
  root.dataset.reduceMotion = String(preferences.reduceMotion)
  root.dataset.reduceTransparency = String(preferences.reduceTransparency)
}

export { STORAGE_KEY, textSizes, readPreferences, applyPreferences }
