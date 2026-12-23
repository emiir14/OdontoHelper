import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Edit2, Plus, Settings2, X } from 'lucide-react';
import { DEFAULT_CURRENCY, formatMoney } from '../core/clinic/clinicHelpers';
import { CurrencyCode, TreatmentCatalogItem } from '../core/types';
import { useAppStoreShallow } from '../store/useAppStore';
import { TreatmentCatalogItemModal, TreatmentCatalogModal } from './TreatmentCatalogModal';

interface TreatmentPickerInputProps {
  value: string;
  selectedPrice?: number;
  selectedCurrency?: CurrencyCode;
  label?: string;
  placeholder?: string;
  required?: boolean;
  error?: string | null;
  errorId?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onChangeText: (text: string) => void;
  onSelectCatalogItem: (item: TreatmentCatalogItem) => void;
  onBlur?: () => void;
  onClear?: () => void;
}

export const TreatmentPickerInput: React.FC<TreatmentPickerInputProps> = ({
  value,
  selectedPrice,
  selectedCurrency,
  label = 'Tratamiento',
  placeholder = 'Seleccionar o escribir tratamiento...',
  required = false,
  error = null,
  errorId,
  inputRef,
  onChangeText,
  onSelectCatalogItem,
  onBlur,
  onClear,
}) => {
  const { treatmentCatalog, settings, createTreatmentCatalogItem } = useAppStoreShallow((s) => ({
    treatmentCatalog: s.treatmentCatalog,
    settings: s.settings,
    createTreatmentCatalogItem: s.createTreatmentCatalogItem,
  }));
  const defaultCurrency = settings?.currency || DEFAULT_CURRENCY;
  const showCurrencyCode = Boolean(settings?.showCurrencyCode);

  const [open, setOpen] = useState(false);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [itemModalState, setItemModalState] = useState<{
    item: TreatmentCatalogItem | null;
    draftName: string;
  } | null>(null);
  const [quickSaving, setQuickSaving] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const activeCatalog = useMemo(
    () => treatmentCatalog.filter((it) => it.isActive !== false),
    [treatmentCatalog]
  );

  const filteredCatalog = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return activeCatalog;
    return activeCatalog.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.code || '').toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q)
    );
  }, [activeCatalog, value]);

  const exactMatch = useMemo(() => {
    const clean = value.trim().toLowerCase();
    if (!clean) return true;
    return activeCatalog.some((it) => it.name.toLowerCase() === clean);
  }, [activeCatalog, value]);

  const handleQuickSaveCurrent = async () => {
    const cleanName = value.trim();
    if (!cleanName) {
      setItemModalState({ item: null, draftName: '' });
      setOpen(false);
      return;
    }
    const price = Number(selectedPrice);
    if (Number.isFinite(price) && price > 0) {
      setQuickSaving(true);
      try {
        const created = await createTreatmentCatalogItem({
          name: cleanName,
          defaultPrice: price,
          currency: selectedCurrency || defaultCurrency,
          isActive: true,
        });
        if (created) {
          onSelectCatalogItem(created);
          setOpen(false);
        }
      } finally {
        setQuickSaving(false);
      }
    } else {
      setItemModalState({ item: null, draftName: cleanName });
      setOpen(false);
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative">
        <div
          className={`relative rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            error
              ? 'border-rose-400 dark:border-rose-600 ring-1 ring-rose-400/25'
              : open
              ? 'border-teal-600 ring-1 ring-teal-600/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
          }`}
        >
          <span className="absolute -top-2 left-3 px-1 bg-white dark:bg-slate-900 text-[11px] font-medium text-teal-700 dark:text-teal-400 pointer-events-none">
            {label}
          </span>

          <div className="flex items-center gap-1 px-3 py-2.5">
            <input
              ref={inputRef}
              type="text"
              required={required}
              value={value}
              onFocus={() => setOpen(true)}
              onBlur={onBlur}
              onChange={(e) => {
                onChangeText(e.target.value);
                setOpen(true);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error && errorId ? errorId : undefined}
              placeholder={placeholder}
              className="w-full bg-transparent text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden"
            />

            {selectedPrice !== undefined && selectedPrice > 0 && value.trim() && (
              <span className="hidden sm:inline-block shrink-0 text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400 pr-1">
                {formatMoney(selectedPrice, selectedCurrency || defaultCurrency, showCurrencyCode)}
              </span>
            )}

            {value && (
              <button
                type="button"
                onClick={() => {
                  onChangeText('');
                  onClear?.();
                  setOpen(true);
                }}
                aria-label="Limpiar tratamiento"
                title="Limpiar tratamiento"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-label="Desplegar tratamientos precargados"
              title="Desplegar u ocultar la lista de tratamientos del arancel"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer shrink-0"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {open && (
          <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl overflow-hidden">
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {filteredCatalog.length === 0 ? (
                <div className="px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                  Sin coincidencias en tu arancel.
                </div>
              ) : (
                filteredCatalog.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCatalogItem(item);
                        setOpen(false);
                      }}
                      title={`Seleccionar ${item.name} del arancel`}
                      className="flex-1 text-left min-w-0 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-teal-700 dark:text-teal-300 shrink-0">
                        {formatMoney(
                          item.defaultPrice,
                          item.currency || defaultCurrency,
                          showCurrencyCode
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setItemModalState({ item, draftName: '' });
                        setOpen(false);
                      }}
                      title="Editar tratamiento y precio"
                      aria-label={`Editar ${item.name}`}
                      className="p-1 text-slate-400 hover:text-teal-600 rounded cursor-pointer shrink-0"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
              {!exactMatch && value.trim() ? (
                <button
                  type="button"
                  disabled={quickSaving}
                  onClick={() => void handleQuickSaveCurrent()}
                  title={`Guardar "${value.trim()}" en tu catálogo de tratamientos y precios`}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    Crear &ldquo;{value.trim()}&rdquo; en mi arancel
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setItemModalState({ item: null, draftName: '' });
                    setOpen(false);
                  }}
                  title="Crear un nuevo tratamiento personalizado en tu arancel"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nuevo tratamiento</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowCatalogModal(true);
                  setOpen(false);
                }}
                title="Abrir el catálogo completo de tratamientos y precios"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Administrar arancel</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <p
          id={errorId}
          role="alert"
          className="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
        >
          {error}
        </p>
      )}

      {itemModalState && (
        <TreatmentCatalogItemModal
          item={itemModalState.item}
          initialDraftName={itemModalState.draftName}
          onSaved={(saved) => onSelectCatalogItem(saved)}
          onClose={() => setItemModalState(null)}
        />
      )}

      {showCatalogModal && (
        <TreatmentCatalogModal
          onSelectCreated={(item) => onSelectCatalogItem(item)}
          onClose={() => setShowCatalogModal(false)}
        />
      )}
    </>
  );
};
