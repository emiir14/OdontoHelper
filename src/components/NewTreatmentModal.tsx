import React, { useId, useRef, useState } from 'react';
import { FilePlus2, Minus, Plus } from 'lucide-react';
import {
  DEFAULT_CURRENCY,
  formatMoney,
  getSelectableCurrencyOptions,
  toLocalIsoDate,
} from '../core/clinic/clinicHelpers';
import {
  hasNewTreatmentFieldErrors,
  validateNewTreatmentFields,
  validateTreatmentTooth,
} from '../core/clinic/treatmentValidation';
import type { NewTreatmentFieldKey } from '../core/clinic/treatmentValidation';
import { normalizeFdiTooth } from '../core/clinical/fdi';
import { CurrencyCode, TreatmentCatalogItem } from '../core/types';
import { useAppStoreShallow } from '../store/useAppStore';
import { TreatmentPickerInput } from './TreatmentPickerInput';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

interface NewTreatmentModalProps {
  patientId: string;
  patientName: string;
  onClose: () => void;
}

export const NewTreatmentModal: React.FC<NewTreatmentModalProps> = ({
  patientId,
  patientName,
  onClose,
}) => {
  const {
    settings,
    professionals,
    activeProfessionalId,
    treatmentCatalog,
    recordTreatment,
    showToast,
  } = useAppStoreShallow((s) => ({
    settings: s.settings,
    professionals: s.professionals,
    activeProfessionalId: s.activeProfessionalId,
    treatmentCatalog: s.treatmentCatalog,
    recordTreatment: s.recordTreatment,
    showToast: s.showToast,
  }));

  const defaultCurrency = settings?.currency || DEFAULT_CURRENCY;
  const showCurrencyCode = Boolean(settings?.showCurrencyCode);
  const firstCatalog = treatmentCatalog.find((it) => it.isActive !== false);

  const [date, setDate] = useState(toLocalIsoDate());
  const [toothFdi, setToothFdi] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [procedure, setProcedure] = useState(firstCatalog?.name || '');
  const [unitPrice, setUnitPrice] = useState(
    firstCatalog ? String(firstCatalog.defaultPrice) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    firstCatalog?.currency || defaultCurrency
  );
  const [alsoRecordEvolution, setAlsoRecordEvolution] = useState(true);
  const [saving, setSaving] = useState(false);
  const [visibleFieldErrors, setVisibleFieldErrors] = useState<
    Record<NewTreatmentFieldKey, boolean>
  >({
    date: false,
    toothFdi: false,
    procedure: false,
    unitPrice: false,
  });

  const dateInputRef = useRef<HTMLInputElement>(null);
  const toothInputRef = useRef<HTMLInputElement>(null);
  const procedureInputRef = useRef<HTMLInputElement>(null);
  const unitPriceInputRef = useRef<HTMLInputElement>(null);
  const fieldIdPrefix = useId();
  const dateErrorId = `${fieldIdPrefix}-date-error`;
  const toothErrorId = `${fieldIdPrefix}-tooth-error`;
  const procedureErrorId = `${fieldIdPrefix}-procedure-error`;
  const unitPriceErrorId = `${fieldIdPrefix}-unit-price-error`;

  const fieldErrors = validateNewTreatmentFields({
    date,
    toothFdi,
    procedure,
    unitPrice,
  });
  const dateError = visibleFieldErrors.date ? fieldErrors.date : null;
  const toothFdiError = visibleFieldErrors.toothFdi ? fieldErrors.toothFdi : null;
  const procedureError = visibleFieldErrors.procedure ? fieldErrors.procedure : null;
  const unitPriceError = visibleFieldErrors.unitPrice ? fieldErrors.unitPrice : null;

  const numericPrice = Math.max(0, Number(unitPrice) || 0);
  const subtotal = Math.round(numericPrice * quantity * 100) / 100;
  const normalizedTooth = normalizeFdiTooth(toothFdi);

  const setFieldVisible = (field: NewTreatmentFieldKey, visible: boolean) => {
    setVisibleFieldErrors((prev) =>
      prev[field] === visible ? prev : { ...prev, [field]: visible }
    );
  };

  const handleFieldBlur = (field: Exclude<NewTreatmentFieldKey, 'toothFdi'>) => {
    setFieldVisible(field, visibleFieldErrors[field] || Boolean(fieldErrors[field]));
  };

  const handleSelectCatalog = (item: TreatmentCatalogItem) => {
    setProcedure(item.name);
    setUnitPrice(String(item.defaultPrice));
    setCurrency(item.currency || defaultCurrency);
  };

  const handleProcedureTextChange = (text: string) => {
    setProcedure(text);
    const match = treatmentCatalog.find(
      (it) => it.isActive !== false && it.name.toLowerCase() === text.trim().toLowerCase()
    );
    if (match) {
      setUnitPrice(String(match.defaultPrice));
      setCurrency(match.currency || defaultCurrency);
      return;
    }
    setUnitPrice('');
    setCurrency(defaultCurrency);
  };

  const handleToothBlur = () => {
    if (normalizedTooth && normalizedTooth !== toothFdi) {
      setToothFdi(normalizedTooth);
    }
    setFieldVisible(
      'toothFdi',
      visibleFieldErrors.toothFdi || Boolean(validateTreatmentTooth(toothFdi))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateNewTreatmentFields({
      date,
      toothFdi,
      procedure,
      unitPrice,
    });
    if (hasNewTreatmentFieldErrors(errors)) {
      setVisibleFieldErrors({
        date: Boolean(errors.date),
        toothFdi: Boolean(errors.toothFdi),
        procedure: Boolean(errors.procedure),
        unitPrice: Boolean(errors.unitPrice),
      });
      if (errors.date) {
        dateInputRef.current?.focus();
      } else if (errors.toothFdi) {
        toothInputRef.current?.focus();
      } else if (errors.procedure) {
        procedureInputRef.current?.focus();
      } else if (errors.unitPrice) {
        unitPriceInputRef.current?.focus();
      }
      return;
    }

    const cleanProcedure = procedure.trim();
    const cleanTooth = normalizedTooth || undefined;
    const prof =
      professionals.find((p) => p.id === activeProfessionalId) || professionals[0];
    const toothSuffix = cleanTooth ? ` (Pieza ${cleanTooth})` : '';
    const qtySuffix = quantity > 1 ? ` x${quantity}` : '';
    const concept = `${cleanProcedure}${toothSuffix}${qtySuffix}`;

    setSaving(true);
    try {
      await recordTreatment({
        transaction: {
          patientId,
          patientName,
          type: 'charge',
          currency,
          amount: subtotal,
          paymentMethod: 'cargo_clinico',
          concept,
          date,
          professionalId: prof?.id,
          professionalName: prof?.fullName,
        },
        evolution: alsoRecordEvolution
          ? {
              patientId,
              date,
              toothFdi: cleanTooth,
              procedure: cleanProcedure,
              description: `Tratamiento realizado${cleanTooth ? ` en pieza ${cleanTooth}` : ''}${
                quantity > 1 ? ` (${quantity} sesiones/unidades)` : ''
              }. Importe imputado: ${formatMoney(subtotal, currency, true)}.`,
              highlightColor: 'teal',
              professionalId: prof?.id,
              professionalName: prof?.fullName,
            }
          : null,
      });

      onClose();
    } catch (err) {
      showToast(
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo guardar el tratamiento. Intentá nuevamente.',
        'warning'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      size="md"
      title="Nuevo tratamiento"
      subtitle={patientName}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            title="Cerrar sin guardar el tratamiento"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="new-treatment-modal-form"
            variant="primary"
            size="sm"
            loading={saving}
            title="Imputar el tratamiento en la cuenta del paciente y registrar evolución clínica si corresponde"
          >
            Guardar tratamiento
          </Button>
        </>
      }
    >
      <form
        id="new-treatment-modal-form"
        onSubmit={handleSubmit}
        noValidate
        className="space-y-5"
      >
        {/* Row 1: Fecha + Toggle evolución */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 max-w-[230px]">
            <div className="relative">
              <span className="absolute -top-2 left-3 px-1 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-500 dark:text-slate-400 pointer-events-none">
                Fecha
              </span>
              <input
                ref={dateInputRef}
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                onBlur={() => handleFieldBlur('date')}
                aria-invalid={Boolean(dateError)}
                aria-describedby={dateError ? dateErrorId : undefined}
                className={`w-full px-3 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-900 font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-teal-600 ${
                  dateError
                    ? 'border-rose-400 dark:border-rose-600'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              />
            </div>
            {dateError && (
              <p
                id={dateErrorId}
                role="alert"
                className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
              >
                {dateError}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setAlsoRecordEvolution((v) => !v)}
            title={
              alsoRecordEvolution
                ? 'Se guardará también en Historia (Evolución clínica)'
                : 'Solo se cargará en Cuenta Corriente'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              alsoRecordEvolution
                ? 'border-teal-600/40 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
            }`}
          >
            <FilePlus2 className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">
              {alsoRecordEvolution ? 'También evoluciona' : 'Solo cargo'}
            </span>
          </button>
        </div>

        {/* Row 2: Pieza + Cantidad stepper */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
          <div className="sm:col-span-6 relative">
            <input
              ref={toothInputRef}
              type="text"
              value={toothFdi}
              onChange={(e) => setToothFdi(e.target.value)}
              onBlur={handleToothBlur}
              placeholder="Pieza (ej: 1.6)"
              aria-invalid={Boolean(toothFdiError)}
              aria-describedby={toothFdiError ? toothErrorId : undefined}
              className={`w-full px-3 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-900 font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:border-teal-600 ${
                toothFdiError
                  ? 'border-rose-400 dark:border-rose-600'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
            {toothFdiError && (
              <p
                id={toothErrorId}
                role="alert"
                className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
              >
                {toothFdiError}
              </p>
            )}
          </div>

          <div className="sm:col-span-6 flex flex-col items-start sm:items-center">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Cantidad
            </span>
            <div className="inline-flex items-center gap-4 px-2 py-1">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                title="Disminuir cantidad"
                aria-label="Disminuir cantidad"
                className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 min-w-[24px] text-center">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => q + 1)}
                title="Aumentar cantidad"
                aria-label="Aumentar cantidad"
                className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Row 3: Tratamiento searchable catalog picker */}
        <TreatmentPickerInput
          value={procedure}
          selectedPrice={numericPrice}
          selectedCurrency={currency}
          required
          error={procedureError}
          errorId={procedureErrorId}
          inputRef={procedureInputRef}
          onChangeText={handleProcedureTextChange}
          onSelectCatalogItem={handleSelectCatalog}
          onBlur={() => handleFieldBlur('procedure')}
          onClear={() => {
            setUnitPrice('');
            setCurrency(defaultCurrency);
          }}
        />

        {/* Row 4: Precio * + Moneda * */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="relative">
              <span className="absolute -top-2 left-3 px-1 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-500 dark:text-slate-400 pointer-events-none">
                Precio *
              </span>
              <input
                ref={unitPriceInputRef}
                type="number"
                required
                min="0.01"
                step="0.01"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                onBlur={() => handleFieldBlur('unitPrice')}
                placeholder="3000"
                aria-invalid={Boolean(unitPriceError)}
                aria-describedby={unitPriceError ? unitPriceErrorId : undefined}
                className={`w-full px-3 py-2.5 text-sm rounded-xl border bg-white dark:bg-slate-900 font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-teal-600 ${
                  unitPriceError
                    ? 'border-rose-400 dark:border-rose-600'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              />
            </div>
            {unitPriceError && (
              <p
                id={unitPriceErrorId}
                role="alert"
                className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
              >
                {unitPriceError}
              </p>
            )}
          </div>

          <div className="relative">
            <span className="absolute -top-2 left-3 px-1 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-500 dark:text-slate-400 pointer-events-none">
              Moneda *
            </span>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-teal-600 cursor-pointer"
            >
              {getSelectableCurrencyOptions(currency).map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.name} ({opt.code})
                </option>
              ))}
            </select>
          </div>
        </div>

        {quantity > 1 && subtotal > 0 && (
          <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              Total ({quantity} unidades):
            </span>
            <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
              {formatMoney(subtotal, currency, showCurrencyCode)}
            </span>
          </div>
        )}
      </form>
    </Modal>
  );
};
