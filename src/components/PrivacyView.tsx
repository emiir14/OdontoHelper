import { ShieldCheck, HardDrive, Cpu, Database, FileLock2 } from 'lucide-react';

export const PrivacyView: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 mb-2">
          <ShieldCheck className="w-4 h-4" />
          <span>Privacidad por diseño (Privacy by Design)</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Arquitectura de privacidad y datos
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
          OdontoHelper transcribe el audio en la nube con Groq previa aceptación del consentimiento y sincroniza fichas clínicas, odontogramas, pacientes, proveedores y agenda en Cloudflare Workers y Cloudflare D1.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <HardDrive className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            1. Audio temporal en sesión (sin guardado en local)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Los audios no quedan grabados en local ni archivados en servidores: solo se mantienen temporalmente en memoria mientras dura la sesión para transcribirlos con Groq o descargarlos en .wav antes de cerrar.
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <Cpu className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            2. Transcripción exclusiva con Groq
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Con el aviso de privacidad aceptado, el audio sale de este dispositivo, pasa por el Worker de OdontoHelper en Cloudflare (que no lo almacena ni lo persiste en disco) y se procesa en los servidores de Groq usando el secreto del servidor (GROQ_API_KEY). El proveedor puede retener las entradas hasta 30 días salvo que esté activo Zero Data Retention en su consola.
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <Database className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            3. Base multi-tenant en Cloudflare D1
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Los registros clínicos, evoluciones, odontogramas, pacientes, proveedores y agenda se almacenan en Cloudflare D1 aislados por consultorio (workspace_id) con sesiones autenticadas mediante cookies HttpOnly.
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <FileLock2 className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            4. Control total y eliminación de datos
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            El profesional conserva el control absoluto: puede liberar el audio en memoria tras transcribir, exportar textos o respaldos en .wav, y eliminar consultas o registros clínicos en cualquier momento.
          </p>
        </div>
      </div>

      {/* Practical Clinical Usage Guide (ARG & URU) */}
      <div className="p-6 rounded-3xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800/80 space-y-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <ShieldCheck className="w-4 h-4 text-teal-600" />
          <span>Guía rápida de buenas prácticas en consulta clínica</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800/60">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200">
              1. Consentimiento e identificación
            </h3>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Informá brevemente al paciente si usás transcripción en la nube y obtené su consentimiento para confeccionar su ficha odontológica. Por buena práctica clínica y resguardo ético, podés titular la sesión con sus iniciales o número de historia clínica/cédula interna.
            </p>
          </div>

          <div className="space-y-1 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800/60">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200">
              2. Ubicación del micrófono
            </h3>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Ubicá el teléfono o micrófono a 40–70 cm de tu zona de habla. El filtro acústico incorporado atenúa ruidos de saliva y succión, pero orientar el micrófono hacia vos garantiza máxima fidelidad fonética.
            </p>
          </div>

          <div className="space-y-1 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800/60">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200">
              3. Dicción y nomenclatura FDI
            </h3>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Dictá hallazgos de forma fluida usando la terminología habitual (ej: <em>«pieza 1.6 cara oclusal con caries de esmalte», «recambio de composite 2.4 mesial»</em>). El vocabulario dental integrado normaliza piezas y caras automáticamente.
            </p>
          </div>

          <div className="space-y-1 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800/60">
            <h3 className="font-semibold text-slate-800 dark:text-slate-200">
              4. Cierre y evolución médica
            </h3>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Al finalizar la atención, usá el botón <strong>«Copiar todo»</strong> o guardá la evolución directo en la ficha clínica en Cloudflare D1. Una vez transcrita la consulta, el audio temporal se puede liberar al instante.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
