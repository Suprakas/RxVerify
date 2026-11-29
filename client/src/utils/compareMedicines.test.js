import { compareMedicines } from './compareMedicines';

describe('compareMedicines', () => {
  test('matches names loosely and flags quantity differences', () => {
    const rows = compareMedicines(
      [
        { name: 'Amoxicillin', dosage: '500 mg', quantity: 21 },
        { name: 'Paracetamol', dosage: '650 mg', quantity: 10 },
      ],
      [
        { name: 'AMOXICILLIN 500', dosage: '500mg', quantity: 21, confidence: 'high' },
        { name: 'Paracetamol', dosage: '650 mg', quantity: 15, confidence: 'medium' },
      ]
    );
    expect(rows.map((r) => r.result)).toEqual(['match', 'quantity']);
  });

  test('reports entries missing from the file and extra items on the file', () => {
    const rows = compareMedicines([{ name: 'Cetirizine', quantity: 5 }], [{ name: 'Ibuprofen', quantity: null, confidence: 'low' }]);
    expect(rows.map((r) => r.result)).toEqual(['missing', 'extra']);
  });

  test('an unknown AI quantity is not treated as a mismatch', () => {
    const rows = compareMedicines([{ name: 'Metformin', quantity: 60 }], [{ name: 'Metformin', quantity: null }]);
    expect(rows[0].result).toBe('match');
  });

  test('each AI row is used once', () => {
    const rows = compareMedicines(
      [
        { name: 'Vitamin D', quantity: 1 },
        { name: 'Vitamin D', quantity: 1 },
      ],
      [{ name: 'Vitamin D', quantity: 1 }]
    );
    expect(rows.map((r) => r.result)).toEqual(['match', 'missing']);
  });

    test('flags a dosage difference, ignoring spaces and case', () => {
    const rows = compareMedicines(
      [
        { name: 'Montelukast', dosage: '5 mg', quantity: 10 },
        { name: 'Azithromycin', dosage: '500 MG', quantity: 3 },
      ],
      [
        { name: 'Montelukast', dosage: '10 mg', quantity: 10 },
        { name: 'Azithromycin', dosage: '500mg', quantity: 3 },
      ]
    );
    expect(rows.map((r) => r.result)).toEqual(['dosage', 'match']);
  });

  test('a dosage difference wins over a quantity difference', () => {
    const rows = compareMedicines([{ name: 'Montelukast', dosage: '5 mg', quantity: 5 }], [{ name: 'Montelukast', dosage: '10 mg', quantity: 10 }]);
    expect(rows[0].result).toBe('dosage');
  });

  test('an unknown dosage on either side is not a mismatch', () => {
    const rows = compareMedicines([{ name: 'Metformin', dosage: '', quantity: 60 }], [{ name: 'Metformin', dosage: '500 mg', quantity: 60 }]);
    expect(rows[0].result).toBe('match');
  });
});
