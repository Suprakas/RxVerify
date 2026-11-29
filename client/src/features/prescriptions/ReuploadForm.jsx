import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useDispatch } from 'react-redux';
import { useResubmitPrescriptionMutation } from './prescriptionsApi';
import { useGetConfigQuery } from '../auth/authApi';
import { getErrorInfo } from '../../app/api';
import { showToast } from '../../app/toastSlice';
import { resubmitSchema, applyServerErrors } from '../../utils/schemas';
import { todayIso } from '../../utils/format';
import FormField from '../../components/FormField/FormField';
import FileUpload from '../../components/FileUpload/FileUpload';
import MedicinesFields from '../../components/MedicinesFields/MedicinesFields';
import Button from '../../components/Button/Button';

const toDateInput = (value) => (value ? String(value).slice(0, 10) : '');

/**
 * Shown when the pharmacist asks for more information. The customer's original
 * entries are pre-filled so they can correct them; a new file is optional,
 * because often only the typed order was wrong.
 */
export default function ReuploadForm({ prescription }) {
  const dispatch = useDispatch();
  const { data: config } = useGetConfigQuery();
  const [resubmit, { isLoading, error }] = useResubmitPrescriptionMutation();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(resubmitSchema),
    defaultValues: {
      patientName: prescription.patientName || '',
      doctorName: prescription.doctorName || '',
      issueDate: toDateInput(prescription.issueDate),
      // The previous message was for the last review; start with an empty one.
      notes: '',
      medicines: (prescription.medicines || []).map(({ name, dosage, quantity }) => ({ name, dosage: dosage || '', quantity })),
      file: undefined,
    },
  });

  const onSubmit = async ({ notes, file, ...details }) => {
    try {
      await resubmit({ id: prescription.id, ...details, notes: notes || undefined, file }).unwrap();
      dispatch(showToast({ message: 'Sent back for review. A pharmacist will check it again.', tone: 'success' }));
    } catch (err) {
      applyServerErrors(getErrorInfo(err).details, setError);
    }
  };

  const serverError = error ? getErrorInfo(error) : null;

  return (
    <form className="card reupload rx-form" onSubmit={handleSubmit(onSubmit)} noValidate aria-labelledby="reupload-title">
      <div>
        <h2 id="reupload-title" className="card__title">
          Update and send back
        </h2>
        <p className="muted">Fix anything the pharmacist pointed out. Your earlier entries are filled in below.</p>
      </div>

      <div className="rx-form__grid">
        <FormField label="Patient name" error={errors.patientName?.message} required>
          <input type="text" autoComplete="name" {...register('patientName')} />
        </FormField>
        <FormField label="Doctor name" error={errors.doctorName?.message} required>
          <input type="text" {...register('doctorName')} />
        </FormField>
        <FormField label="Issue date" error={errors.issueDate?.message} required>
          <input type="date" max={todayIso()} {...register('issueDate')} />
        </FormField>
      </div>

      <MedicinesFields control={control} register={register} errors={errors} />

      <Controller
        name="file"
        control={control}
        render={({ field }) => (
          <FileUpload
            label="New prescription file"
            required={false}
            value={field.value || null}
            onChange={(file) => field.onChange(file || undefined)}
            error={errors.file?.message}
            maxMb={config?.maxUploadMb || 5}
          />
        )}
      />

      <FormField label="Message for the pharmacist" hint="Optional, up to 500 characters" error={errors.notes?.message}>
        <textarea rows={2} {...register('notes')} />
      </FormField>

      {serverError && !Object.keys(serverError.details || {}).length && (
        <p className="form-alert" role="alert">
          {serverError.message}
        </p>
      )}

      <div className="rx-form__actions">
        <Button type="submit" loading={isLoading}>
          Send for review
        </Button>
      </div>
    </form>
  );
}
