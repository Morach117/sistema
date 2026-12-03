import { beforeEach, expect, it } from 'vitest'
import { readInventoryJournal, writeInventoryJournal } from './inventoryCountJournal'

beforeEach(() => localStorage.clear())
const row = (id, cantidad) => ({ product: { id }, cantidad, version: 0, revision: 1, observacion: '' })

it('merges independent products from two screens instead of replacing the whole journal', () => {
  const first = new Map([[3, row(3, '2')]])
  const second = new Map([[4, row(4, '7')]])
  writeInventoryJournal('7:2', first, new Map())
  writeInventoryJournal('7:2', second, new Map())
  expect([...readInventoryJournal('7:2').keys()]).toEqual([3, 4])
})

it('prevents an old response from removing a newer capture made after navigating back', () => {
  const initial = new Map([[3, row(3, '2')]])
  const oldBaseline = new Map()
  writeInventoryJournal('7:2', initial, oldBaseline)
  const newBaseline = readInventoryJournal('7:2')
  const newer = new Map([[3, { ...row(3, '23'), revision: 2 }]])
  writeInventoryJournal('7:2', newer, newBaseline)
  writeInventoryJournal('7:2', new Map(), oldBaseline)
  expect(readInventoryJournal('7:2').get(3).cantidad).toBe('23')
})

it('keeps the existing disk capture and reports a collision for the same product', () => {
  writeInventoryJournal('7:2', new Map([[3, row(3, '2')]]), new Map())
  expect(() => writeInventoryJournal('7:2', new Map([[3, row(3, '9')]]), new Map())).toThrow('Otra pantalla')
  expect(readInventoryJournal('7:2').get(3).cantidad).toBe('2')
})
