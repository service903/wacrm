import { describe, expect, it } from 'vitest'

import {
  DEFAULT_TALLY_LEDGERS,
  partyLedgerName,
  sanitizeLedgerNames,
  tallyAmount,
  tallyMastersXml,
  tallyVouchersXml,
  xmlEscape,
  type TallyInvoice,
} from './tally'

const base: TallyInvoice = {
  number: 'ZHA/26-27/0001',
  invoice_date: '2026-12-01',
  doc_type: 'tax_invoice',
  status: 'paid',
  customer_name: 'Anil & Sons <Kochi>',
  customer_phone: '919847012345',
  customer_gstin: '32ABCDE1234F1Z5',
  customer_address: 'MG Road,\nKochi',
  place_of_supply: '32',
  items: [{ name: 'AC', quantity: 1 }, { name: 'Stand', quantity: 2 }],
  taxable: 2795678,
  cgst: 251611,
  sgst: 251611,
  igst: 0,
  total: 3298900,
  payment_method: 'UPI',
  transaction_id: 'T123',
  paid_at: '2026-12-01T20:00:00Z', // 2 December in India
}

const amounts = (xml: string) => [...xml.matchAll(/<ALLLEDGERENTRIES\.LIST>.*?<AMOUNT>(-?[\d.]+)<\/AMOUNT><\/ALLLEDGERENTRIES\.LIST>/g)].map((m) => Number(m[1]))

describe('helpers', () => {
  it('formats amounts and escapes XML', () => {
    expect(tallyAmount(3298900)).toBe('32989.00')
    expect(tallyAmount(5)).toBe('0.05')
    expect(xmlEscape(`A&B <"x">'`)).toBe('A&amp;B &lt;&quot;x&quot;&gt;&apos;')
  })

  it('names customer ledgers uniquely', () => {
    expect(partyLedgerName({ customer_name: ' Anil  Kumar ', customer_phone: '+91 98470 12345' })).toBe('Anil Kumar (9847012345)')
    expect(partyLedgerName({ customer_name: '', customer_phone: '919847012345' })).toBe('Customer 9847012345')
    expect(partyLedgerName({ customer_name: '', customer_phone: null })).toBe('Cash customer')
  })

  it('cleans ledger names and keeps defaults for blanks', () => {
    expect(sanitizeLedgerNames({ sales: '  Sales @ 18%\n', cgst: '', receipt: 42 })).toEqual({
      ...DEFAULT_TALLY_LEDGERS,
      sales: 'Sales @ 18%',
    })
  })
})

describe('vouchers', () => {
  const range = { from: '2026-12-01', to: '2026-12-31' }

  it('makes a balanced sales voucher and a receipt on the India payment date', () => {
    const { xml, sales, receipts } = tallyVouchersXml([base], DEFAULT_TALLY_LEDGERS, range)
    expect(sales).toBe(1)
    expect(receipts).toBe(1)
    const vouchers = xml.split('<VOUCHER ').slice(1)
    for (const v of vouchers) {
      const sum = amounts(v).reduce((a, b) => a + b, 0)
      expect(Math.abs(sum)).toBeLessThan(0.001)
    }
    expect(vouchers[0]).toContain('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>')
    expect(vouchers[0]).toContain('<AMOUNT>-32989.00</AMOUNT>')
    expect(vouchers[0]).toContain('<LEDGERNAME>Output CGST</LEDGERNAME>')
    expect(vouchers[0]).not.toContain('Output IGST')
    expect(vouchers[0]).toContain('<BILLTYPE>New Ref</BILLTYPE>')
    expect(vouchers[1]).toContain('<DATE>20261202</DATE>')
    expect(vouchers[1]).toContain('<BILLTYPE>Agst Ref</BILLTYPE>')
    expect(xml).toContain('Anil &amp; Sons &lt;Kochi&gt; (9847012345)')
  })

  it('uses IGST for other states, skips cancelled, and keeps to the range', () => {
    const inter = { ...base, number: 'B', place_of_supply: '29', cgst: 0, sgst: 0, igst: 503222, status: 'unpaid' as const }
    const cancelled = { ...base, number: 'C', status: 'cancelled' as const }
    const earlier = { ...base, number: 'D', invoice_date: '2026-11-30', paid_at: '2026-12-03T05:00:00Z' }
    const { xml, sales, receipts } = tallyVouchersXml([inter, cancelled, earlier], DEFAULT_TALLY_LEDGERS, range)
    expect(sales).toBe(1) // B only; D was billed in November
    expect(receipts).toBe(1) // D was paid in December
    expect(xml).toContain('Output IGST')
    expect(xml).not.toContain('>C<')
  })
})

describe('masters', () => {
  it('lists each customer once with GST details, plus the account ledgers', () => {
    const xml = tallyMastersXml([base, { ...base, number: 'X2' }], DEFAULT_TALLY_LEDGERS)
    expect(xml.match(/<PARENT>Sundry Debtors<\/PARENT>/g)).toHaveLength(1)
    expect(xml).toContain('<PARTYGSTIN>32ABCDE1234F1Z5</PARTYGSTIN>')
    expect(xml).toContain('<LEDSTATENAME>Kerala</LEDSTATENAME>')
    expect(xml).toContain('<ADDRESS>MG Road, Kochi</ADDRESS>')
    expect(xml).toContain('<GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>')
    expect(xml).toContain('<PARENT>Bank Accounts</PARENT>')
    const noAccounts = tallyMastersXml([base], DEFAULT_TALLY_LEDGERS, { includeAccountLedgers: false })
    expect(noAccounts).not.toContain('Duties')
  })
})
