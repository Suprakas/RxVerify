const { describeChanges } = require('../../src/utils/describeChanges');

const existing = {
  patientName: 'Suprakash Ballav',
  doctorName: 'Dr. Meera Banerjee',
  issueDate: new Date('2026-11-28'),
  medicines: [
    { name: 'Azithromycin', dosage: '500 mg', quantity: 3 },
    { name: 'Montelukast', dosage: '5 mg', quantity: 10 },
    { name: 'Cetirizine', dosage: '10 mg', quantity: 5 },
  ],
};

describe('describeChanges', () => {
  test('lists changed, added and removed medicines', () => {
    const changes = describeChanges(existing, {
      medicines: [
        { name: 'Azithromycin', dosage: '500 mg', quantity: 3 },
        { name: 'montelukast', dosage: '10 mg', quantity: 10 },
        { name: 'Vitamin C', dosage: '500 mg', quantity: 15 },
      ],
    });
    expect(changes).toEqual(['montelukast: 5 mg × 10 → 10 mg × 10', 'Added Vitamin C 500 mg × 15', 'Removed Cetirizine 10 mg × 5']);
  });

  test('reports detail changes and ignores fields that stayed the same', () => {
    const changes = describeChanges(existing, {
      patientName: 'Suprakash Ballav',
      doctorName: 'Dr. M. Banerjee',
      issueDate: new Date('2026-11-27'),
    });
    expect(changes).toEqual(['Doctor: Dr. Meera Banerjee → Dr. M. Banerjee', 'Issue date: 2026-11-28 → 2026-11-27']);
  });

  test('returns nothing when nothing changed', () => {
    expect(describeChanges(existing, { ...existing, issueDate: new Date('2026-11-28') })).toEqual([]);
  });
});
