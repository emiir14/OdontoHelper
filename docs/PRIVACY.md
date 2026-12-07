# Política de Privacidad y Modelo de Consentimiento - OdontoHelper

> **AVISO LEGAL:** Este documento es una guía técnica orientativa. Cada consultorio debe validar los textos legales de consentimiento ante su asesoría jurídica según la normativa vigente de protección de datos personales aplicable (Ley N° 18.331 en Uruguay u homólogas regionales).

---

## 1. Principios de Privacidad y Seguridad

1. **Aislamiento Multi-Consultorio en Cloudflare D1:** Cada consultorio dispone de su propio `workspace_id`. Todas las consultas de historias clínicas, pacientes, odontogramas, agenda, finanzas y glosario se filtran en el servidor por el espacio de trabajo autenticado.
2. **Transcripción con Groq bajo Consentimiento:** El dictado por voz se envía a **Groq LLC** únicamente a través del proxy autenticado `/api/groq-transcribe` ejecutado en Cloudflare Workers. La clave de API reside exclusivamente como secreto de servidor (`GROQ_API_KEY`).
3. **Audio Efímero en Sesión:** Por defecto, el audio grabado permanece únicamente en memoria RAM durante la sesión activa para permitir su transcripción, reproducción o exportación en `.wav`, y no se archiva en servidores de OdontoHelper.
4. **Derivaciones Clínicas Protegidas:** Los enlaces compartidos con especialistas muestran exclusivamente la ficha clínica, odontograma, periodontograma y evoluciones, manteniendo presupuestos, caja diaria y finanzas ocultos.

---

## 2. Texto Sugerido para el Consentimiento Informado

> **Consentimiento Informado para Dictado Clínico de la Consulta Odontológica**
>
> Por la presente, el/la paciente autoriza al profesional tratante a utilizar la herramienta **OdontoHelper** para registrar temporalmente la voz durante la consulta con el único fin de transcribirla y confeccionar la Historia Clínica Odontológica digital.
>
> Se informa al paciente que:
> 1. El audio se procesa mediante el servicio de transcripción **Groq** para generar el texto clínico y no queda almacenado de forma permanente en la plataforma salvo contratación expresa de archivo.
> 2. La historia clínica resultante queda resguardada bajo secreto profesional en el sistema privado del consultorio.
> 3. El paciente puede revocar este consentimiento en cualquier momento antes o durante la consulta.
