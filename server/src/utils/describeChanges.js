/**
 * Builds a short, human-readable list of what a customer changed when they
 * resubmit a prescription, for the audit trail. Example:
 *   ['Montelukast: 5 mg × 10 → 10 mg × 10', 'Added Vitamin C 500 mg × 15']
 */

const medKey = (name) => String(name || '').trim().toLowerCase();
const dayOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : '');

function formatMed(m) {
  return [m.dosage, `× ${m.quantity}`].filter(Boolean).join(' ');
}

function describeMedicineChanges(before = [], after = []) {
  const changes = [];
  const remaining = new Map(before.map((m) => [medKey(m.name), m]));

  after.forEach((m) => {
    const old = remaining.get(medKey(m.name));
    if (!old) {
      changes.push(`Added ${m.name} ${formatMed(m)}`);
      return;
    }
    remaining.delete(medKey(m.name));
    if ((old.dosage || '') !== (m.dosage || '') || Number(old.quantity) !== Number(m.quantity)) {
      changes.push(`${m.name}: ${formatMed(old)} → ${formatMed(m)}`);
    }
  });

  remaining.forEach((m) => changes.push(`Removed ${m.name} ${formatMed(m)}`));
  return changes;
}

/** Compares the stored prescription with the fields the customer sent. */
function describeChanges(existing, data) {
  const changes = [];
  if (data.patientName !== undefined && data.patientName !== existing.patientName) {
    changes.push(`Patient: ${existing.patientName} → ${data.patientName}`);
  }
  if (data.doctorName !== undefined && data.doctorName !== existing.doctorName) {
    changes.push(`Doctor: ${existing.doctorName} → ${data.doctorName}`);
  }
  if (data.issueDate !== undefined && dayOf(data.issueDate) !== dayOf(existing.issueDate)) {
    changes.push(`Issue date: ${dayOf(existing.issueDate)} → ${dayOf(data.issueDate)}`);
  }
  if (data.medicines !== undefined) {
    changes.push(...describeMedicineChanges(existing.medicines, data.medicines));
  }
  return changes;
}

module.exports = { describeChanges, describeMedicineChanges };
