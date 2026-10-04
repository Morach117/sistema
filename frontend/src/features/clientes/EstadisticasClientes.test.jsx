import { render, screen, within, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { EvolucionCompras, ResumenCompras } from './EstadisticasClientes'
afterEach(cleanup)
describe('Monthly statistics', () => {
  it('keeps an older selected month inside a twelve-month chart window', () => {
    const data = Array.from({length:24}, (_,i) => ({mes:`${2025 + Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}`,totalGastado:100,totalCompras:1}))
    render(<EvolucionCompras data={data} selectedMonth="2025-06" />)
    const chart=screen.getByRole('region',{name:'Evolución mensual de compras'})
    expect(within(chart).getByRole('button',{name:/junio de 2025/})).toHaveAttribute('aria-pressed','true')
    expect(within(chart).queryByRole('button',{name:/diciembre de 2026/})).not.toBeInTheDocument()
    expect(within(chart).getAllByRole('button')).toHaveLength(6)
  })
  it('represents a zero month as zero height while retaining its selectable button', () => {
    render(<EvolucionCompras data={[{mes:'2026-08',totalGastado:0,totalCompras:0},{mes:'2026-09',totalGastado:500,totalCompras:2}]} />)
    const zero=screen.getByRole('button',{name:'agosto de 2026: $0.00, 0 compras'})
    expect(zero).toBeEnabled()
    expect(zero.querySelector('[style]')).toHaveStyle({height:'0%'})
  })
  it('leaves unavailable statistics distinct from legitimate zero totals', () => {
    render(<ResumenCompras />)
    expect(screen.getByLabelText('Estadísticas del cliente')).not.toHaveTextContent('$0.00')
    expect(screen.getAllByText('—')).toHaveLength(3)
  })
})
