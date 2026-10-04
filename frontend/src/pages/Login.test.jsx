import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { clearSession, readSession } from '@/auth/session'
import api from '@/lib/api'
import Login from './Login'

vi.mock('@/lib/api', () => ({ default: { post: vi.fn() } }))

afterEach(() => {
  cleanup()
  clearSession()
  vi.clearAllMocks()
})

function renderLogin() {
  render(<MemoryRouter initialEntries={['/login']}><Routes><Route path="/login" element={<Login />} /><Route path="/dashboard" element={<h1>Operación abierta</h1>} /></Routes></MemoryRouter>)
}

it('lets the user reveal and hide a password without changing the credentials sent', async () => {
  const user = { id: 1, usuario: 'ana', nombre: 'Ana', rol: 'admin', permisos: [] }
  api.post.mockResolvedValue({ data: { success: true, token: 'signed-token', user } })
  renderLogin()
  fireEvent.change(screen.getByLabelText(/^usuario$/i), { target: { value: 'ana' } })
  const password = screen.getByLabelText(/^contraseña$/i)
  fireEvent.change(password, { target: { value: 'clave-de-prueba' } })
  expect(password).toHaveAttribute('type', 'password')
  fireEvent.click(screen.getByRole('button', { name: /mostrar contraseña/i }))
  expect(password).toHaveAttribute('type', 'text')
  expect(password).toHaveValue('clave-de-prueba')
  fireEvent.click(screen.getByRole('button', { name: /ocultar contraseña/i }))
  expect(password).toHaveAttribute('type', 'password')
  fireEvent.click(screen.getByRole('button', { name: /iniciar sesión/i }))
  await screen.findByRole('heading', { name: 'Operación abierta' })
  expect(api.post).toHaveBeenCalledWith('/api/auth/login', { usuario: 'ana', password: 'clave-de-prueba' })
  expect(readSession()).toEqual({ token: 'signed-token', user })
})

it('keeps credentials available to correct when the server rejects a login', async () => {
  api.post.mockRejectedValue({ response: { data: { error: 'Usuario o contraseña incorrectos' } } })
  renderLogin()
  fireEvent.change(screen.getByLabelText(/^usuario$/i), { target: { value: 'ana' } })
  fireEvent.change(screen.getByLabelText(/^contraseña$/i), { target: { value: 'otra-clave' } })
  fireEvent.click(screen.getByRole('button', { name: /iniciar sesión/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Usuario o contraseña incorrectos')
  expect(screen.getByLabelText(/^usuario$/i)).toHaveValue('ana')
  expect(screen.getByLabelText(/^contraseña$/i)).toHaveValue('otra-clave')
  await waitFor(() => expect(screen.getByRole('button', { name: /iniciar sesión/i })).toBeEnabled())
  expect(readSession()).toBeNull()
})
