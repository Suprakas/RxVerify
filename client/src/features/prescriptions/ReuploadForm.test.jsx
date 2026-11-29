import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, mockApi, users, signedInState, readFormData } from '../../test/utils';

const config = () => [200, { aiEnabled: false, maxUploadMb: 5, lockMinutes: 10 }];

const needsInfo = {
  id: 'rx9',
  patientName: 'Suprakash Ballav',
  doctorName: 'Dr. Meera Banerjee',
  issueDate: '2026-11-28T00:00:00.000Z',
  notes: 'I am allergic to penicillin.',
  medicines: [
    { name: 'Azithromycin', dosage: '500 mg', quantity: 3 },
    { name: 'Montelukast', dosage: '5 mg', quantity: 10 },
  ],
  status: 'NEEDS_INFO',
  decisionReason: 'Montelukast should be 10 mg.',
  createdAt: '2026-11-29T03:26:00.000Z',
  fileCount: 1,
  currentFile: { originalName: 'rx.jpg', mimeType: 'image/jpeg' },
};

function setup(onResubmit) {
  const calls = mockApi({
    'GET /api/config': config,
    'GET /api/prescriptions/rx9': () => [200, { prescription: needsInfo }],
    'GET /api/prescriptions/rx9/audit': () => [200, { entries: [] }],
    'GET /api/prescriptions/rx9/file': () => [200, {}],
    'PUT /api/prescriptions/rx9/resubmit': onResubmit || (() => [200, { prescription: { ...needsInfo, status: 'SUBMITTED' } }]),
  });
  renderApp('/prescriptions/rx9', { preloadedState: signedInState(users.customer) });
  return calls;
}

describe('ReuploadForm (needs info)', () => {
  test('pre-fills the earlier entries so the customer can correct them', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: /update and send back/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/patient name/i)).toHaveValue('Suprakash Ballav');
    expect(screen.getByLabelText(/issue date/i)).toHaveValue('2026-11-28');
    expect(screen.getByLabelText(/medicine 2 name/i)).toHaveValue('Montelukast');
    expect(screen.getByText(/\(optional\)/i)).toBeInTheDocument();
  });

  test('sends the corrected order without requiring a new file', async () => {
    let form;
    setup(async ({ request }) => {
      form = readFormData(request);
      return [200, { prescription: { ...needsInfo, status: 'SUBMITTED' } }];
    });

    const dosages = await screen.findAllByLabelText(/^dosage$/i);
    await userEvent.clear(dosages[1]);
    await userEvent.type(dosages[1], '10 mg');
    await userEvent.type(screen.getByLabelText(/message for the pharmacist/i), 'Corrected the dosage');
    await userEvent.click(screen.getByRole('button', { name: /send for review/i }));

    await waitFor(() => expect(form).toBeDefined());
    expect(JSON.parse(form.get('medicines'))).toEqual([
      { name: 'Azithromycin', dosage: '500 mg', quantity: 3 },
      { name: 'Montelukast', dosage: '10 mg', quantity: 10 },
    ]);
    expect(form.get('notes')).toBe('Corrected the dosage');
    expect(form.get('file')).toBeNull();
  });

  test('validates the corrected medicines before sending', async () => {
    const calls = setup();
    const names = await screen.findAllByLabelText(/medicine \d name/i);
    await userEvent.clear(names[0]);
    await userEvent.click(screen.getByRole('button', { name: /send for review/i }));
    expect(await screen.findByText('Enter the medicine name')).toBeInTheDocument();
    expect(calls.some((c) => c.key === 'PUT /api/prescriptions/rx9/resubmit')).toBe(false);
  });
});
