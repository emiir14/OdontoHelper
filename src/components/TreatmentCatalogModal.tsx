import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookMarked, Check, Edit2, Plus, Search, Trash2 } from 'lucide-react';
import {
  DEFAULT_CURRENCY,
  formatMoney,
  getSelectableCurrencyOptions,
} from '../core/clinic/clinicHelpers';
import {
  hasTreatmentCatalogFieldErrors,
  validateTreatmentCatalogFields,
} from '../core/clinic/treatmentValidation';
import type { TreatmentCatalogFieldKey } from '../core/clinic/treatmentValidation';
import { CurrencyCode, TreatmentCatalogItem } from '../core/types';
import { useAppStoreShallow } from '../store/useAppStore';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { inputClass, inputMonoClass, labelCompactClass, selectClass } from './ui/uiClasses';

export interface TreatmentCatalogItemModalProps {
  onClose: () => void;
  item?: TreatmentCatalogItem | null;
  initialDraftName?: string;
  onSaved?: (item: TreatmentCatalogItem) => void;
  zIndexClass?: string;
}

export const TreatmentCatalogItemModal: React.FC<TreatmentCatalogItemModalProps> = ({
  onClose,
  item = null,
  initialDraftName = '',
  onSaved,
  zIndexClass = 'z-[70]',
}) => {
  const {
    settings,
    createTreatmentCatalogItem,
    updateTreatmentCatalogItem,
    showToast,
  } = useAppStoreShallow((s) => ({
    settings: s.settings,
    createTreatmentCatalogItem: s.createTreatmentCatalogItem,
    updateTreatmentCatalogItem: s.updateTreatmentCatalogItem,
    showToast: s.showToast,
  }));

  const defaultCurrency = settings?.currency || DEFAULT_CURRENCY;
  const isEditing = Boolean(item);

  const [name, setName] = useState(item?.name || initialDraftName);
  const [code, setCode] = useState(item?.code || '');
  const [category, setCategory] = useState(item?.category || '');
  const [defaultPrice, setDefaultPrice] = useState(
    item ? String(item.defaultPrice) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    item?.currency || defaultCurrency
  );
  const [saving, setSaving] = useState(false);
  const [visibleFieldErrors, setVisibleFieldErrors] = useState<
    Record<TreatmentCatalogFieldKey, boolean>
  >({
    name: false,
    defaultPrice: false,
  });

  const nameInputRef = useRef<HTMLInputElement>(null);
  const defaultPriceInputRef = useRef<HTMLInputElement>(null);
  const fieldIdPrefix = useId();
  const nameErrorId = `${fieldIdPrefix}-name-error`;
  const defaultPriceErrorId = `${fieldIdPrefix}-price-error`;

  const fieldErrors = validateTreatmentCatalogFields({ name, defaultPrice });
  const nameError = visibleFieldErrors.name ? fieldErrors.name : null;
  const defaultPriceError = visibleFieldErrors.defaultPrice
    ? fieldErrors.defaultPrice
    : null;

  const setFieldVisible = (field: TreatmentCatalogFieldKey, visible: boolean) => {
    setVisibleFieldErrors((prev) =>
      prev[field] === visible ? prev : { ...prev, [field]: visible }
    );
  };

  const handleFieldBlur = (field: TreatmentCatalogFieldKey) => {
    setFieldVisible(field, visibleFieldErrors[field] || Boolean(fieldErrors[field]));
  };

  useEffect(() => {
    setName(item?.name || initialDraftName);
    setCode(item?.code || '');
    setCategory(item?.category || '');
    setDefaultPrice(item ? String(item.defaultPrice) : '');
    setCurrency(item?.currency || defaultCurrency);
    setVisibleFieldErrors({ name: false, defaultPrice: false });
  }, [item, initialDraftName, defaultCurrency]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateTreatmentCatalogFields({ name, defaultPrice });
    if (hasTreatmentCatalogFieldErrors(errors)) {
      setVisibleFieldErrors({
        name: Boolean(errors.name),
        defaultPrice: Boolean(errors.defaultPrice),
      });
      if (errors.name) {
        nameInputRef.current?.focus();
      } else if (errors.defaultPrice) {
        defaultPriceInputRef.current?.focus();
      }
      return;
    }
    const cleanName = name.trim();
    const numericPrice = Number(defaultPrice);

    const cleanCode = code.trim() || undefined;
    const cleanCategory = category.trim() || undefined;

    setSaving(true);
    try {
      if (item) {
        await updateTreatmentCatalogItem(item.id, {
          name: cleanName,
          code: cleanCode,
          category: cleanCategory,
          defaultPrice: numericPrice,
          currency,
        });
        onSaved?.({
          ...item,
          name: cleanName,
          code: cleanCode,
          category: cleanCategory,
          defaultPrice: numericPrice,
          currency,
          updatedAt: Date.now(),
        });
        onClose();
      } else {
        const created = await createTreatmentCatalogItem({
          name: cleanName,
          code: cleanCode,
          category: cleanCategory,
          defaultPrice: numericPrice,
          currency,
          isActive: true,
        });
        if (created) {
          onSaved?.(created);
          onClose();
        }
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo guardar el tratamiento.',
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
      zIndexClass={zIndexClass}
      icon={
        <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
          <BookMarked className="w-4 h-4" />
        </div>
      }
      title={isEditing ? 'Editar tratamiento del arancel' : 'Nuevo tratamiento'}
      subtitle="Se guardará en tu arancel para reutilizarlo en presupuestos y cuentas."
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            title="Cancelar y cerrar ventana"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="treatment-catalog-item-form"
            variant="primary"
            size="sm"
            loading={saving}
            icon={<Check className="w-3.5 h-3.5" />}
            title={
              isEditing
                ? 'Guardar cambios en el arancel'
                : 'Guardar nuevo tratamiento en tu arancel'
            }
          >
            {isEditing ? 'Guardar cambios' : 'Agregar tratamiento'}
          </Button>
        </>
      }
    >
      <form
        id="treatment-catalog-item-form"
        onSubmit={handleSubmit}
        noValidate
        className="space-y-4"
      >
        <div>
          <label className={labelCompactClass}>Tratamiento / Prestación *</label>
          <input
            ref={nameInputRef}
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => handleFieldBlur('name')}
            placeholder="Ej: Mantenimiento periodontal"
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? nameErrorId : undefined}
            className={`${inputClass} ${
              nameError ? 'border-rose-400 dark:border-rose-600' : ''
            }`}
            autoFocus
          />
          {nameError && (
            <p
              id={nameErrorId}
              role="alert"
              className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
            >
              {nameError}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCompactClass}>Precio *</label>
            <input
              ref={defaultPriceInputRef}
              type="number"
              required
              min="0"
              step="0.01"
              value={defaultPrice}
              onChange={(e) => setDefaultPrice(e.target.value)}
              onBlur={() => handleFieldBlur('defaultPrice')}
              placeholder="3000"
              aria-invalid={Boolean(defaultPriceError)}
              aria-describedby={defaultPriceError ? defaultPriceErrorId : undefined}
              className={`${inputMonoClass} ${
                defaultPriceError ? 'border-rose-400 dark:border-rose-600' : ''
              }`}
            />
            {defaultPriceError && (
              <p
                id={defaultPriceErrorId}
                role="alert"
                className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
              >
                {defaultPriceError}
              </p>
            )}
          </div>

          <div>
            <label className={labelCompactClass}>Moneda *</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className={selectClass}
            >
              {getSelectableCurrencyOptions(currency).map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.name} ({opt.code})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label className={labelCompactClass}>Código (opcional)</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Ej: PER-01"
              className={inputMonoClass}
            />
          </div>

          <div className="sm:col-span-7">
            <label className={labelCompactClass}>Especialidad / Categoría (opcional)</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Ej: Periodoncia, Endodoncia..."
              className={inputClass}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
};

export interface TreatmentCatalogPanelProps {
  onClose?: () => void;
  initialEditId?: string | null;
  initialDraftName?: string;
  onSelectCreated?: (item: TreatmentCatalogItem) => void;
  embedded?: boolean;
}

export const TreatmentCatalogPanel: React.FC<TreatmentCatalogPanelProps> = ({
  onClose,
  initialEditId = null,
  initialDraftName = '',
  onSelectCreated,
  embedded = false,
}) => {
  const {
    treatmentCatalog,
    settings,
    deleteTreatmentCatalogItem,
  } = useAppStoreShallow((s) => ({
    treatmentCatalog: s.treatmentCatalog,
    settings: s.settings,
    deleteTreatmentCatalogItem: s.deleteTreatmentCatalogItem,
  }));

  const defaultCurrency = settings?.currency || DEFAULT_CURRENCY;
  const showCurrencyCode = Boolean(settings?.showCurrencyCode);

  const [query, setQuery] = useState('');
  const [itemModalState, setItemModalState] = useState<{
    item: TreatmentCatalogItem | null;
    draftName: string;
  } | null>(() => {
    if (initialEditId) {
      const found = treatmentCatalog.find((it) => it.id === initialEditId) || null;
      return found ? { item: found, draftName: '' } : null;
    }
    if (initialDraftName) {
      return { item: null, draftName: initialDraftName };
    }
    return null;
  });

  useEffect(() => {
    if (!initialEditId) return;
    const found = treatmentCatalog.find((it) => it.id === initialEditId);
    if (found) {
      setItemModalState({ item: found, draftName: '' });
    }
  }, [initialEditId, treatmentCatalog]);

  const startCreate = () => {
    setItemModalState({ item: null, draftName: '' });
  };

  const startEdit = (item: TreatmentCatalogItem) => {
    setItemModalState({ item, draftName: '' });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return treatmentCatalog.filter((item) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.code || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
      );
    });
  }, [treatmentCatalog, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar tratamiento por nombre, código o especialidad..."
            className={`${inputClass} pl-8`}
          />
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {filtered.length} de {treatmentCatalog.length} tratamientos
          </span>
          <Button
            variant="primary"
            size="xs"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={startCreate}
            title="Agregar un tratamiento personalizado a tu arancel"
          >
            Nuevo tratamiento
          </Button>
        </div>
      </div>

      <div
        className={`${
          embedded ? 'max-h-[60vh]' : 'max-h-80'
        } overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800`}
      >
        {filtered.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-500 space-y-2">
            <p>No hay tratamientos cargados con ese criterio.</p>
            <Button
              variant="soft"
              size="xs"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={startCreate}
              title="Crear un nuevo tratamiento en el arancel"
            >
              Crear tratamiento
            </Button>
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {item.name}
                  </span>
                  {item.code && (
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {item.code}
                    </span>
                  )}
                  {item.category && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      · {item.category}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono tabular-nums font-bold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                  {formatMoney(item.defaultPrice, item.currency || defaultCurrency, showCurrencyCode)}
                </span>
                <button
                  type="button"
                  onClick={() => startEdit(item)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                  title="Editar tratamiento"
                  aria-label={`Editar ${item.name}`}
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteTreatmentCatalogItem(item.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  title="Eliminar del arancel"
                  aria-label={`Eliminar ${item.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {itemModalState && (
        <TreatmentCatalogItemModal
          item={itemModalState.item}
          initialDraftName={itemModalState.draftName}
          onSaved={(saved) => {
            const wasCreate = !itemModalState.item;
            setItemModalState(null);
            if (wasCreate && onSelectCreated) {
              onSelectCreated(saved);
              onClose?.();
            }
          }}
          onClose={() => setItemModalState(null)}
        />
      )}
    </div>
  );
};

interface TreatmentCatalogModalProps {
  onClose: () => void;
  initialEditId?: string | null;
  initialDraftName?: string;
  onSelectCreated?: (item: TreatmentCatalogItem) => void;
}

export const TreatmentCatalogModal: React.FC<TreatmentCatalogModalProps> = ({
  onClose,
  initialEditId = null,
  initialDraftName = '',
  onSelectCreated,
}) => {
  return (
    <Modal
      onClose={onClose}
      size="2xl"
      zIndexClass="z-[60]"
      icon={
        <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
          <BookMarked className="w-4 h-4" />
        </div>
      }
      title="Arancel de tratamientos y precios"
      subtitle="Precargá tus prestaciones y valores para seleccionarlos al instante en Cuentas y Presupuestos."
      footer={
        <Button variant="ghost" size="sm" onClick={onClose} title="Cerrar ventana de arancel">
          Cerrar
        </Button>
      }
    >
      <TreatmentCatalogPanel
        onClose={onClose}
        initialEditId={initialEditId}
        initialDraftName={initialDraftName}
        onSelectCreated={onSelectCreated}
      />
    </Modal>
  );
};
