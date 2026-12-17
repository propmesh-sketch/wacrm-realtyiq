import { describe, it, expect } from 'vitest'
import { findUngroundedNumbers } from './grounding'

describe('findUngroundedNumbers', () => {
  const kb = [
    '3 BHK at Rs 1,25,00,000. RERA: WBRERA/P/KOL/2023/000123. Call +91 98300 12345.',
  ]

  it('passes numbers that are in the sources, whatever the formatting', () => {
    expect(
      findUngroundedNumbers(
        'The 3 BHK is ₹12500000 (WBRERA/P/KOL/2023/000123). Call 9830012345.',
        kb,
      ),
    ).toEqual([])
  })

  it('flags an invented price and RERA number', () => {
    expect(
      findUngroundedNumbers('Price is ₹95,00,000, RERA WBRERA/P/KOL/2024/000999.', kb),
    ).toEqual(['9500000', '2024', '000999'])
  })

  it('ignores single digits and text with no numbers', () => {
    expect(findUngroundedNumbers('Yes, 2 BHK options exist. Shall I call you?', kb)).toEqual([])
  })

  it('accepts numbers the customer said in the conversation', () => {
    expect(findUngroundedNumbers('Noted, budget 80 lakh.', ['my budget is 80 lakh'])).toEqual([])
  })
})
