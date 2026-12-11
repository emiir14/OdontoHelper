import React from 'react';
import { BookMarked } from 'lucide-react';
import { TreatmentCatalogPanel } from './TreatmentCatalogModal';
import {
  cardClass,
  pageContainerNarrowClass,
  pageSubtitleClass,
  pageTitleClass,
} from './ui/uiClasses';

export const ManageCatalogView: React.FC = () => {
  return (
    <div className={`${pageContainerNarrowClass} py-6 sm:py-8 space-y-6`}>
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0 mt-0.5">
          <BookMarked className="w-5 h-5" />
        </div>
        <div>
          <h1 className={pageTitleClass}>Administrar arancel</h1>
          <p className={pageSubtitleClass}>
            Cargá, editá y organizá tus prestaciones odontológicas y precios de referencia para seleccionarlos en segundos al armar presupuestos o cargar cuentas.
          </p>
        </div>
      </div>

      <section className={`${cardClass} p-4 sm:p-6`}>
        <TreatmentCatalogPanel embedded />
      </section>
    </div>
  );
};
