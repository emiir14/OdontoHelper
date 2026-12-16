import { describe, expect, it } from 'vitest';
import {
  extractAppointmentFromTranscript,
  extractPatientFromTranscript,
  extractProviderFromTranscript,
} from '../src/core/clinical/entityExtractor';

describe('extractPatientFromTranscript', () => {
  it('extracts structured patient fields from natural Spanish clinical dictation', () => {
    const transcript =
      'Nuevo paciente Lucía Fernández, DNI 35.420.118, tiene 33 años, nació el 12 de mayo de 1988, teléfono 11 5544 3322, correo lucia arroba gmail punto com, domicilio Av. Santa Fe 1420, obra social OSDE, afiliado 405012, alergia a la penicilina, antecedentes hipertensión controlada, motivo de consulta dolor agudo en pieza 3.6.';

    const res = extractPatientFromTranscript(transcript);

    expect(res.fullName).toBe('Lucía Fernández');
    expect(res.dni).toBe('35.420.118');
    expect(res.age).toBe('33');
    expect(res.birthDate).toBe('1988-05-12');
    expect(res.phone).toBe('11 5544 3322');
    expect(res.email).toBe('lucia@gmail.com');
    expect(res.address).toBe('Av. Santa Fe 1420');
    expect(res.insuranceProvider).toBe('OSDE');
    expect(res.insuranceNumber).toBe('405012');
    expect(res.allergies).toContain('penicilina');
    expect(res.medicalHistory).toContain('hipertensión controlada');
    expect(res.chiefComplaint).toContain('pieza 3.6');
    expect(res.notes).toBe('');
  });

  it('extracts all filiation fields and ticks every positive anamnesis checkbox while respecting negations', () => {
    const fullDictation = [
      'Paciente Lucía Fernández, sexo femenino, documento DNI 35.420.118, 36 años, fecha de nacimiento 12 de mayo de 1990,',
      'teléfono 099 412 890, teléfono alternativo 2408 1122, correo lucia punto fernandez arroba gmail punto com,',
      'domicilio Av. 18 de Julio 1234, cobertura FONASA, afiliado 405012, ocupación docente, estado civil casada,',
      'contacto de emergencia Juan Gómez, teléfono de emergencia 098 123 456.',
      'Alergias: penicilina.',
      'Antecedentes médicos: hipertensión arterial controlada, diabetes tipo 2, cardiopatía leve, trastornos de coagulación, reacción adversa a la anestesia, bruxismo nocturno, tabaquismo, embarazo de 14 semanas, antecedentes infecciosos previos.',
      'Medicación habitual: enalapril 10 mg, metformina 850 mg.',
      'Motivo de consulta: dolor agudo al morder en pieza 4.6.',
    ].join(' ');

    const res = extractPatientFromTranscript(fullDictation);

    expect(res.fullName).toBe('Lucía Fernández');
    expect(res.documentType).toBe('DNI');
    expect(res.dni).toBe('35.420.118');
    expect(res.gender).toBe('F');
    expect(res.age).toBe('36');
    expect(res.birthDate).toBe('1990-05-12');
    expect(res.phone).toBe('099 412 890');
    expect(res.secondaryPhone).toBe('2408 1122');
    expect(res.email).toBe('lucia.fernandez@gmail.com');
    expect(res.address).toBe('Av. 18 de Julio 1234');
    expect(res.insuranceProvider).toBe('FONASA');
    expect(res.insuranceNumber).toBe('405012');
    expect(res.occupation).toBe('Docente');
    expect(res.maritalStatus).toBe('Casada');
    expect(res.emergencyContactName).toBe('Juan Gómez');
    expect(res.emergencyContactPhone).toBe('098 123 456');
    expect(res.allergies).toContain('penicilina');
    expect(res.medicalHistory).toContain('hipertensión arterial controlada');
    expect(res.medicalHistory).toContain('antecedentes infecciosos previos');
    expect(res.anamnesis).toEqual({
      hypertension: true,
      diabetes: true,
      heartCondition: true,
      coagulationDisorder: true,
      anesthesiaReaction: true,
      bruxism: true,
      smoking: true,
      pregnancy: true,
      infectiousHistory: true,
      takesMedication: true,
      medicationDetail: 'enalapril 10 mg, metformina 850 mg',
    });

    const negated = extractPatientFromTranscript(
      'Paciente Carlos Ruiz, no hipertenso, sin diabetes, niega bruxismo y no fuma.'
    );
    expect(negated.anamnesis).toBeUndefined();
  });

  it('autocompleta la ficha completa y organiza las notas desde un dictado de urgencia', () => {
    const transcript = [
      'Paciente Lucía Fernández, sexo femenino, documento DNI 35420118, 36 años de edad, fecha de nacimiento el 12 de mayo del 1990.',
      'Su teléfono es 099 412 890. Teléfono alternativo es 2408 1122. Correo lucía.fernandez.gmail.com.',
      'Ella vive en, su domicilio es, avenida 18 de julio 1234.',
      'Su cobertura es FONASA. Su número de afiliado es 405012.',
      'Su ocupación es docente, estado civil casada, contacto de emergencia Juan Gómez, teléfono de emergencia 098 123 456,',
      'alergias a la penicilina, antecedentes médicos, hipertensión arterial controlada.',
      'Diabetes tipo 2, cardiopatía leve, trastornos de coagulación, reacción adversa a la anestesia, bruxismo nocturno, tabaquismo, embarazo de 14 semanas.',
      'Antecedentes infecciosos previos. Medicación habitual en alapril 10 miligramos. Metformina 850 miligramos.',
      'Tipo de consulta, urgencia. Motivo de consulta, dolor agudo al morder en pieza 4.6,',
      'enfermedad actual comenzó hace 4 días, con sensibilidad al frío y dolor pulsátil nocturno.',
      'Examen extraoral, ATM sin ruidos, ganglios submandilares no palpables, hallazgos intraorales.',
      'Caries penetrantes en la pieza 4.6 con percusión vertical positiva.',
      'Diagnóstico, pulpitis irreversible sintomática en pieza 4.6.',
      'Su plan de tratamiento es, endodoncia mecanizada y restauración con composite.',
      'Procedimiento realizado, apertura cameral, conductometría e irrigación con hipoclorito, anestesia lidocaina al 2% con hipinefrina técnica troncular.',
      'Indicaciones, ibuprofeno 600mg cada 8 horas por 3 días y dieta blanda.',
      'Su próximo control sería en 7 días desde hoy, para una obturación definitiva.',
      'Observaciones, se adjunta radiografía periapical de conductometría, consentimiento informado otorgado y firmado por el paciente.',
    ].join(' ');

    const res = extractPatientFromTranscript(transcript);

    expect(res.fullName).toBe('Lucía Fernández');
    expect(res.documentType).toBe('DNI');
    expect(res.dni).toBe('35420118');
    expect(res.gender).toBe('F');
    expect(res.age).toBe('36');
    expect(res.birthDate).toBe('1990-05-12');
    expect(res.phone).toBe('099 412 890');
    expect(res.secondaryPhone).toBe('2408 1122');
    expect(res.email).toBe('lucia.fernandez@gmail.com');
    expect(res.address).toBe('avenida 18 de julio 1234');
    expect(res.insuranceProvider).toBe('FONASA');
    expect(res.insuranceNumber).toBe('405012');
    expect(res.occupation).toBe('Docente');
    expect(res.maritalStatus).toBe('Casada');
    expect(res.emergencyContactName).toBe('Juan Gómez');
    expect(res.emergencyContactPhone).toBe('098 123 456');
    expect(res.allergies).toBe('penicilina');
    expect(res.chiefComplaint).toBe('Dolor agudo al morder en pieza 4.6');
    expect(res.medicalHistory).toContain('hipertensión arterial controlada');
    expect(res.medicalHistory).toContain('Diabetes tipo 2');
    expect(res.medicalHistory).toContain('Antecedentes infecciosos previos');
    expect(res.medicalHistory).toContain('enalapril 10 mg');
    expect(res.medicalHistory).toContain('Metformina 850 mg');
    expect(res.anamnesis).toMatchObject({
      hypertension: true,
      diabetes: true,
      heartCondition: true,
      coagulationDisorder: true,
      anesthesiaReaction: true,
      bruxism: true,
      smoking: true,
      pregnancy: true,
      infectiousHistory: true,
      takesMedication: true,
    });
    expect(res.notes).not.toContain('Transcripción original');
    expect(res.notes).toContain('Tipo de consulta: Urgencia');
    expect(res.notes).not.toContain('Motivo de consulta:');
    expect(res.notes).not.toContain('hipertensión arterial controlada');
    expect(res.notes).not.toContain('enalapril');
    expect(res.notes).toContain('Diagnóstico: Pulpitis irreversible sintomática en pieza 4.6');
    expect(res.notes).toContain('Procedimiento realizado: Apertura cameral');
    expect(res.notes).toContain('Próximo control: En 7 días');
  });

  it('reconstruye el correo dictado sin "arroba" y detecta mutualista', () => {
    const res = extractPatientFromTranscript(
      'Nuevo paciente Lucía Fernández. Documento 3.542.118. Teléfono 099-123-456. Correo electrónico lucía.fernandez.ejemplo.com. Mutualista médica uruguaya. Alergia a la penicilina. Motivo de consulta, dolor en la pieza 3.6.'
    );

    expect(res.fullName).toBe('Lucía Fernández');
    expect(res.dni).toBe('3.542.118');
    expect(res.phone).toBe('099-123-456');
    expect(res.email).toBe('lucia.fernandez@ejemplo.com');
    expect(res.insuranceProvider).toBe('Mutualista médica uruguaya');
    expect(res.allergies).toBe('penicilina');
    expect(res.chiefComplaint).toBe('Dolor en la pieza 3.6');
  });
});

describe('extractProviderFromTranscript', () => {
  it('extracts structured provider fields from natural Spanish dictation', () => {
    const transcript =
      'Nuevo proveedor Laboratorio Dental Sur, contacto Martín Gómez, CUIT 30-71234567-9, teléfono 11 4890 1122, mail pedidos arroba dentalsur punto com, dirección Av. Rivadavia 4200, productos coronas de zirconio y prótesis flexibles, condiciones de pago cuenta corriente 30 días.';

    const res = extractProviderFromTranscript(transcript);

    expect(res.name).toBe('Laboratorio Dental Sur');
    expect(res.category).toBe('laboratorio');
    expect(res.contactName).toBe('Martín Gómez');
    expect(res.taxId).toBe('30-71234567-9');
    expect(res.phone).toBe('11 4890 1122');
    expect(res.email).toBe('pedidos@dentalsur.com');
    expect(res.address).toBe('Av. Rivadavia 4200');
    expect(res.specialtyOrProducts).toContain('coronas de zirconio');
    expect(res.paymentTerms).toContain('cuenta corriente 30 días');
  });

  it('tolera comas luego de las etiquetas dictadas y correos con TLD de dos etiquetas', () => {
    const transcript =
      'Proveedor Distribuidora Dental Sur. Categoría, Insumos Odontológicos. Persona de contacto, Martín Rodríguez. RUC 214567890012. Teléfono 24001234. Correo electrónico ventas.dentalsur.com.uy. Dirección, Avenida Italia 2345. Condiciones de pago, 30 días.';

    const res = extractProviderFromTranscript(transcript);

    expect(res.name).toBe('Distribuidora Dental Sur');
    expect(res.category).toBe('insumos');
    expect(res.contactName).toBe('Martín Rodríguez');
    expect(res.taxId).toBe('214567890012');
    expect(res.phone).toBe('24001234');
    expect(res.email).toBe('ventas@dentalsur.com.uy');
    expect(res.address).toBe('Avenida Italia 2345');
    expect(res.paymentTerms).toBe('30 días');
  });
});

describe('extractAppointmentFromTranscript', () => {
  // Monday, 2026-11-16
  const refMonday = new Date(2026, 10, 16, 12, 0, 0);

  it('extracts explicit spoken date, time and procedure from consultation closing', () => {
    const res = extractAppointmentFromTranscript(
      'Realizamos apertura cameral en pieza 3.6. Nos vemos el 25 de noviembre a las 15:30 para control de endodoncia.',
      refMonday
    );
    expect(res).not.toBeNull();
    expect(res?.date).toBe('2026-11-25');
    expect(res?.startTime).toBe('15:30');
    expect(res?.procedure.toLowerCase()).toContain('endodoncia');
  });

  it('resolves relative Spanish weekdays and afternoon spoken hours', () => {
    const res = extractAppointmentFromTranscript(
      'Te espero el próximo jueves a las 4 de la tarde para retiro de puntos.',
      refMonday
    );
    expect(res).not.toBeNull();
    expect(res?.date).toBe('2026-11-19');
    expect(res?.startTime).toBe('16:00');
    expect(res?.procedure).toContain('Retiro de puntos');
  });

  it('resolves numeric dates with scheduling cue and relative week offsets', () => {
    const numeric = extractAppointmentFromTranscript(
      'Agendamos turno el 4/12 a las 10 de la mañana para limpieza dental.',
      refMonday
    );
    expect(numeric?.date).toBe('2026-12-04');
    expect(numeric?.startTime).toBe('10:00');

    const offset = extractAppointmentFromTranscript(
      'Volvé en dos semanas a las 9 y media para cementado definitivo.',
      refMonday
    );
    expect(offset?.date).toBe('2026-11-30');
    expect(offset?.startTime).toBe('09:30');
    expect(offset?.procedure).toContain('Cementado definitivo');
  });

  it('ignores birth dates, past dates, and "por la mañana" medication instructions', () => {
    const pastAndMeds = extractAppointmentFromTranscript(
      'Paciente nació el 12 de mayo de 1988. Tuvo dolor el martes pasado. Tomar ibuprofeno 600 mg por la mañana.',
      refMonday
    );
    expect(pastAndMeds).toBeNull();
  });

  it('no confunde el nombre del paciente con el motivo y entiende duraciones habladas', () => {
    const tuesday = new Date(2026, 11, 15, 12, 0, 0);
    const res = extractAppointmentFromTranscript(
      'Agendar turno para Lucía Fernández el viernes a las tres y media de la tarde, tratamiento endodoncia pieza 3.6, duración cuarenta y cinco minutos.',
      tuesday
    );
    expect(res?.date).toBe('2026-12-18');
    expect(res?.startTime).toBe('15:30');
    expect(res?.durationMin).toBe(45);
    expect(res?.procedure.toLowerCase()).toContain('endodoncia');
    expect(res?.procedure).toContain('3.6');
    expect(res?.procedure).not.toContain('Lucía');

    const oneHour = extractAppointmentFromTranscript(
      'Te espero el próximo jueves a las 4 de la tarde para retiro de puntos, duración una hora.',
      refMonday
    );
    expect(oneHour?.durationMin).toBe(60);
  });
});
