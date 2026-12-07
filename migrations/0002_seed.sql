-- Clean initial seed: strictly 2 complete patients + 1 complete provider in demo workspace

INSERT OR IGNORE INTO workspaces (id, name, slug, owner_user_id, created_at, updated_at)
VALUES ('ws_demo_odonto', 'Consultorio Odontológico Dr. Test', 'consultorio-dr-test', 'usr_drtest', 1765000000000, 1765000000000);

INSERT OR IGNORE INTO clinic_professionals (
  id, workspace_id, name, specialty, license_number, role, email, phone, color, can_view_finance, active, created_at, updated_at, deleted_at
) VALUES (
  'prof_drtest_owner', 'ws_demo_odonto', 'Dr. Test', 'Odontología General', 'UY-1042', 'owner',
  'drtest@odontohelper.local', '099 100 200', '#0d9488', 1, 1, 1765000000000, 1765000000000, NULL
);

INSERT OR IGNORE INTO settings (
  workspace_id, theme, transcription_mode, currency_display, show_currency_code, noise_suppression,
  selected_audio_device_id, require_consent, auto_transcribe, sample_rate, active_professional_id,
  onboarding_completed, calendar_feed_token, audio_cloud_tier, audio_cloud_auto_sync, updated_at
) VALUES (
  'ws_demo_odonto', 'system', 'dental', 'UYU', 0, 1, NULL, 1, 1, 16000, 'prof_drtest_owner', 1,
  'ohfeed_demo_odontohelper_uy_2026', 'free', 0, 1765000000000
);

INSERT OR IGNORE INTO workspace_subscriptions (
  workspace_id, plan_tier, billing_cycle, status, trial_starts_at, trial_ends_at,
  current_period_start, current_period_end, is_indefinite, last_payment_method, notes, created_at, updated_at
) VALUES (
  'ws_demo_odonto', 'base', 'annual', 'active', 1765000000000, 1765604800000,
  1765000000000, NULL, 1, 'bank_transfer', 'Plan Profesional activo · Cuenta demo Dr. Test', 1765000000000, 1765000000000
);

INSERT OR IGNORE INTO patients (
  id, workspace_id, full_name, dni, birth_date, age, gender, phone, secondary_phone,
  email, address, group_tag, photo_data_url, insurance_provider, insurance_number,
  document_type, occupation, marital_status, emergency_contact_name, emergency_contact_phone,
  allergies, medical_history, chief_complaint, notes, next_control_date, next_control_note,
  anamnesis_json, physical_exam_json, source_session_id, created_at, updated_at, deleted_at
) VALUES
(
  'pat_seed_01',
  'ws_demo_odonto',
  'Valentina Sofía Rodríguez Méndez',
  '4.892.315-7',
  '1991-06-14',
  '35',
  'F',
  '099 412 870',
  '2711 4590',
  'valentina.rodriguez@correo.uy',
  'Bvar. España 2480, Apto. 402, Pocitos, Montevideo',
  'Ortodoncia y Estética',
  'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22128%22%20height%3D%22128%22%20viewBox%3D%220%200%20128%20128%22%3E%3Crect%20width%3D%22128%22%20height%3D%22128%22%20rx%3D%2264%22%20fill%3D%22%230d9488%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2254%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%23ffffff%22%20font-family%3D%22Arial%2Csans-serif%22%20font-size%3D%2244%22%20font-weight%3D%22700%22%3EVR%3C%2Ftext%3E%3C%2Fsvg%3E',
  'MP Medicina Personalizada',
  'MP-884210',
  'CI',
  'Arquitecta',
  'Soltera',
  'Carlos Rodríguez (Padre)',
  '099 310 520',
  'Alergia leve al látex y sulfamidas',
  'Sin cirugías mayores previas. Episodios ocasionales de cefalea tensional asociados a bruxismo nocturno.',
  'Sensibilidad al frío en cuadrante inferior izquierdo (pieza 3.6) y control de placa oclusal.',
  'Prefiere turnos matutinos antes de las 11:00. Solicitar radiografía periapical de control en próxima visita.',
  '2026-12-22',
  'Control de sensibilidad en pieza 3.6 y ajuste de placa miorrelajante',
  '{"diabetes":false,"hypertension":false,"heartCondition":false,"coagulationDisorder":false,"pregnancy":false,"bruxism":true,"smoking":false,"anesthesiaReaction":false,"infectiousHistory":false,"takesMedication":true,"medicationDetail":"Citrato de magnesio 400 mg/día por la noche","otherNotes":"Usa placa de descarga acrílica superior desde hace 14 meses.","updatedAt":1765000000000}',
  '{"bloodPressure":"115/75 mmHg","mucosa":"Mucosa yugal, labial y palatina normocoloreadas e hidratadas; leve línea alba bilateral","lymphNodes":"Cadenas submandibulares y cervicales no palpables, indoloras","tmj":"Leve chasquido articular derecho en apertura máxima sin desviación ni bloqueo","occlusion":"Clase I de Angle bilateral, sobremordida 2 mm, facetas de desgaste en caninos","oralHygiene":"Buena higiene oral; mínimo cálculo supragingival lingual inferior","observations":"Desgaste incisal leve compatible con bruxismo nocturno. Encías sin sangrado al sondaje.","updatedAt":1765000000000}',
  'registro_inicial',
  1765000000000,
  1765000000000,
  NULL
),
(
  'pat_seed_02',
  'ws_demo_odonto',
  'Martín Alejandro Pereyra Silva',
  '3.641.809-2',
  '1978-11-03',
  '48',
  'M',
  '098 765 210',
  '2408 9912',
  'martin.pereyra@empresa.uy',
  'Av. 18 de Julio 1845, Piso 6, Cordón, Montevideo',
  'Rehabilitación e Implantes',
  'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22128%22%20height%3D%22128%22%20viewBox%3D%220%200%20128%20128%22%3E%3Crect%20width%3D%22128%22%20height%3D%22128%22%20rx%3D%2264%22%20fill%3D%22%230f766e%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2254%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%23ffffff%22%20font-family%3D%22Arial%2Csans-serif%22%20font-size%3D%2244%22%20font-weight%3D%22700%22%3EMP%3C%2Ftext%3E%3C%2Fsvg%3E',
  'CASMU Seguro Privado',
  'CAS-339104',
  'CI',
  'Contador Público',
  'Casado',
  'Lucía Silva (Cónyuge)',
  '098 112 340',
  'Penicilina y amoxicilina (urticaria cutánea documentada)',
  'Hipertensión arterial esencial controlada desde 2021. Ex fumador (dejó hace 4 años).',
  'Evaluación protésica para rehabilitación con implante unitario en zona 4.6 y control periodontal.',
  'Requiere profilaxis antibiótica alternativa con clindamicina o azitromicina ante procedimientos quirúrgicos.',
  '2027-01-12',
  'Control postoperatorio y toma de registro digital para corona sobre implante 4.6',
  '{"diabetes":false,"hypertension":true,"heartCondition":false,"coagulationDisorder":false,"pregnancy":false,"bruxism":false,"smoking":false,"anesthesiaReaction":false,"infectiousHistory":false,"takesMedication":true,"medicationDetail":"Losartán 50 mg/día por la mañana","otherNotes":"Control cardiológico anual al día. Presión arterial estable.","updatedAt":1765000000000}',
  '{"bloodPressure":"128/82 mmHg","mucosa":"Mucosa oral íntegra, hidratada, sin lesiones blancas ni eritematosas","lymphNodes":"Sin adenopatías palpables en región submentoniana ni cervical","tmj":"Apertura bucal 44 mm sin ruidos articulares ni dolor muscular a la palpación","occlusion":"Estable en sector anterior, ausencia clínica de pieza 4.6 con espacio mesiodistal conservado","oralHygiene":"Higiene moderada; placa bacteriana leve en caras linguales de molares inferiores","observations":"Reborde alveolar cicatrizado en zona 4.6 con buena disponibilidad ósea vestibular-lingual.","updatedAt":1765000000000}',
  'registro_inicial',
  1765000001000,
  1765000001000,
  NULL
);

INSERT OR IGNORE INTO providers (
  id, workspace_id, name, category, contact_name, tax_id, phone, email, address,
  specialty_or_products, payment_terms, notes, source_session_id, created_at, updated_at, deleted_at
) VALUES (
  'prov_seed_01',
  'ws_demo_odonto',
  'Laboratorio Dental Río de la Plata',
  'laboratorio',
  'Téc. Dental Federico Álvarez',
  'RUT 21-489203-0018',
  '094 550 820',
  'pedidos@labriodelaplata.uy',
  'Av. Italia 2910, Local 3, Tres Cruces, Montevideo',
  'Coronas de circonio monolítico, disilicato de litio, prótesis sobre implantes y placas miorrelajantes CAD/CAM',
  'Cuenta corriente mensual a 30 días (transferencia BROU o efectivo UYU/USD)',
  'Retiro y entrega sin costo en Montevideo de lunes a viernes de 09:00 a 18:00 hs. Acepta escaneos STL.',
  'registro_inicial',
  1765000000000,
  1765000000000,
  NULL
);
