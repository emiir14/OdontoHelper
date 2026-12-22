import React from 'react';
import {
  ShieldCheck,
  HardDrive,
  Cpu,
  Database,
  FileLock2,
  Scale,
  FileText,
  CreditCard,
  UserCheck,
} from 'lucide-react';

export const PrivacyView: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div>
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 mb-2">
          <ShieldCheck className="w-4 h-4" />
          <span>Privacidad, resguardo clínico y términos legales</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Privacidad y Términos y Condiciones de Uso
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
          Información transparente sobre cómo OdontoHelper procesa los dictados por voz, resguarda las historias clínicas de tu consultorio y regula las condiciones de uso de la plataforma.
        </p>
      </div>

      {/* Section A: Privacy & Technical Architecture */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-4 h-4 text-teal-600" />
          <span>Política de Privacidad y Arquitectura de Datos</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <HardDrive className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              1. Audio temporal en sesión (sin guardado en la nube)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Ese audio se envía solo para transcribirlo a texto en la nube y se mantiene en la memoria temporal de esta pestaña para que puedas escucharlo o descargarlo en .wav. Se libera cuando lo borrás manualmente, al recargar la página o al cerrar la pestaña: nunca se guarda en la base ni en un servidor de archivos.
            </p>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <Cpu className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              2. Transcripción en la nube con Groq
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
              Los registros clínicos, evoluciones, odontogramas, pacientes, proveedores, presupuestos, caja y agenda se almacenan en Cloudflare D1 aislados por consultorio (workspace_id) con sesiones autenticadas mediante cookies HttpOnly. Los correos transaccionales (invitaciones y avisos de cambio de contraseña) se envían a través de Resend, que procesa la dirección del destinatario y el contenido del mensaje únicamente para entregarlo.
            </p>
          </div>

          <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <FileLock2 className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              4. Portabilidad y control total del profesional
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Tus datos son siempre tuyos: podés descargar en un clic un respaldo completo en .zip con todas las fichas, evoluciones, presupuestos y caja desde Configuración o Reportes, liberar buffers en memoria o eliminar consultas cuando lo desees.
            </p>
          </div>
        </div>
      </div>

      {/* Section B: Terms & Conditions */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <Scale className="w-4 h-4 text-teal-600" />
          <span>Términos y Condiciones Generales de OdontoHelper</span>
        </div>

        <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileText className="w-4 h-4 text-teal-600 shrink-0" />
              <span>1. Objeto del servicio</span>
            </h3>
            <p>
              OdontoHelper es una herramienta digital de apoyo administrativo y clínico para odontólogos y consultorios odontológicos. Incluye gestión de historias clínicas, odontogramas, periodontogramas, agenda de turnos, presupuestos, caja y transcripción asistida de dictados por voz.
            </p>
          </div>

          <div className="space-y-1.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-teal-600 shrink-0" />
              <span>2. Responsabilidad clínica y consentimiento de pacientes</span>
            </h3>
            <p>
              El profesional odontólogo actuante es el único responsable por la veracidad de los registros médicos, diagnósticos, prescripciones, consentimientos informados y tratamientos consignados en cada ficha clínica. La plataforma asiste en la transcripción y organización de la información, pero todo texto dictado o autocompletado debe ser revisado y validado por el profesional antes de incorporarse definitivamente a la historia clínica.
            </p>
            <p>
              El titular de la cuenta declara informar a sus pacientes cuando utilice grabación y transcripción asistida de consultas, en cumplimiento de la normativa vigente de protección de datos personales y salud (Uruguay Ley N° 18.331 y equivalentes regionales).
            </p>
          </div>

          <div className="space-y-1.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-teal-600 shrink-0" />
              <span>3. Planes, período de prueba y cupos de dictado</span>
            </h3>
            <p>
              Las cuentas nuevas disponen de un período de prueba gratuita (7 días o mes promocional para consultorios fundadores) antes de seleccionar un plan pago (Plan Base con 50 h/mes o Plan Pro con 75 h/mes). Una vez vencido el período vigente, el consultorio conserva acceso de solo lectura para consultar y exportar su información histórica hasta regularizar o renovar su suscripción.
            </p>
          </div>

          <div className="space-y-1.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileLock2 className="w-4 h-4 text-teal-600 shrink-0" />
              <span>4. Propiedad de los datos, confidencialidad y disponibilidad</span>
            </h3>
            <p>
              Cada consultorio conserva el 100% de la titularidad sobre su base de pacientes, evoluciones, archivos adjuntos y registros contables. OdontoHelper no vende, cede ni utiliza historias clínicas ni datos de pacientes para publicidad ni entrenamiento de modelos propios. En caso de baja voluntaria, el profesional puede exportar la totalidad de su información mediante el respaldo descargable completo en formato ZIP.
            </p>
          </div>

          <div className="space-y-1.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              5. Seguridad de acceso y uso aceptable
            </h3>
            <p>
              Cada usuario debe custodiar la confidencialidad de sus credenciales de acceso, actualizar su contraseña periódicamente desde su perfil profesional y cerrar sesión en equipos compartidos. Queda prohibido el uso automatizado abusivo, la ingeniería inversa de endpoints privados o el almacenamiento de contenido ajeno a la práctica odontológica.
            </p>
          </div>
        </div>
      </div>

      {/* Section C: Practical Clinical Usage Guide (ARG & URU) */}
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
