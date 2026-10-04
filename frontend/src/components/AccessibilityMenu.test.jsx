import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import AccessibilityMenu from './AccessibilityMenu'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  delete document.documentElement.dataset.textSize
  delete document.documentElement.dataset.highContrast
  delete document.documentElement.dataset.reduceMotion
  delete document.documentElement.dataset.reduceTransparency
})

describe('AccessibilityMenu', () => {
  it('restores and persists solid surfaces, then resets visual preferences', () => {
    window.localStorage.setItem('papeleria-accessibility-preferences', JSON.stringify({ reduceTransparency: true }))
    render(<AccessibilityMenu />)
    expect(document.documentElement.dataset.reduceTransparency).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /abrir opciones de lectura/i }))
    expect(screen.getByRole('checkbox', { name: /reducir transparencias/i })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: /reducir transparencias/i }))
    expect(document.documentElement.dataset.reduceTransparency).toBe('false')
    expect(JSON.parse(window.localStorage.getItem('papeleria-accessibility-preferences'))).toMatchObject({ reduceTransparency: false })
    fireEvent.click(screen.getByRole('checkbox', { name: /alto contraste/i }))
    fireEvent.click(screen.getByRole('button', { name: /restablecer ajustes/i }))
    expect(document.documentElement.dataset.highContrast).toBe('false')
    expect(document.documentElement.dataset.reduceTransparency).toBe('false')
  })

  it('closes when the operator clicks outside the menu', () => {
    render(<><AccessibilityMenu /><button type="button">Otro control</button></>)

    fireEvent.click(screen.getByRole('button', { name: /abrir opciones de lectura/i }))
    expect(screen.getByRole('region', { name: /opciones de lectura/i })).toBeVisible()

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Otro control' }))
    expect(screen.queryByRole('region', { name: /opciones de lectura/i })).not.toBeInTheDocument()
  })

  it('persists the selected text size without changing the page container', () => {
    render(<AccessibilityMenu />)

    fireEvent.click(screen.getByRole('button', { name: /abrir opciones de lectura/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Grande' }))

    expect(document.documentElement.dataset.textSize).toBe('large')
    expect(JSON.parse(window.localStorage.getItem('papeleria-accessibility-preferences'))).toMatchObject({ textSize: 'large' })
  })

  it('moves focus into the options and returns it to the reading control after Escape', () => {
    render(<AccessibilityMenu />)
    const trigger = screen.getByRole('button', { name: /abrir opciones de lectura/i })
    fireEvent.click(trigger)
    const normal = screen.getByRole('button', { name: 'Normal' })
    expect(normal).toHaveFocus()

    fireEvent.keyDown(normal, { key: 'Escape' })

    expect(screen.queryByRole('region', { name: /opciones de lectura/i })).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })
})
