-- ============================================================================
-- OdontoHelper · Crear cuenta con acceso completo indefinido (Supabase SQL Editor)
-- ============================================================================
-- Importante: "acceso completo indefinido" NO es un permiso del usuario, es el
-- estado de la suscripción del consultorio (public.workspace_subscriptions).
-- El usuario en auth.users solo sirve para iniciar sesión.
--
-- Ruta recomendada (2 pasos):
--   1. Supabase -> Authentication -> Users -> Add user
--      - Email + contraseña
--      - Activar "Auto Confirm User"
--      (el trigger on_auth_user_created crea workspace, perfil y prueba de 7 días)
--   2. Ejecutar el bloque A de este archivo con el email de esa cuenta.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- BLOQUE A: dar acceso completo sin vencimiento a una cuenta ya existente
-- (recomendado; reemplazar el email)
-- ----------------------------------------------------------------------------
update public.workspace_subscriptions s
set plan_tier = 'base',
    billing_cycle = 'annual',
    status = 'active',
    current_period_start = coalesce(
      s.current_period_start,
      (extract(epoch from now()) * 1000)::bigint
    ),
    current_period_end = null,
    pending_transfer_id = null,
    notes = 'Plan Profesional indefinido (admin)',
    updated_at = (extract(epoch from now()) * 1000)::bigint
from public.workspaces w
join auth.users u on u.id = w.owner_id
where s.workspace_id = w.id
  and lower(u.email) = lower('dr.nombre@clinica.com');

-- Cómo lo interpreta la app:
--   plan_tier = 'base'   -> Plan Profesional (uso clínico completo)
--   status = 'active'    -> suscripción vigente
--   current_period_end = null -> "Sin vencimiento" (isIndefinite)


-- ----------------------------------------------------------------------------
-- BLOQUE B (alternativa): crear el usuario Y dejarlo indefinido, todo por SQL
-- ----------------------------------------------------------------------------
-- Toca auth.users y auth.identities, que son esquemas administrados por
-- Supabase. Funciona, pero no es la vía oficial: si Supabase cambia el esquema
-- de Auth, este bloque puede dejar de funcionar. Usalo solo si no querés pasar
-- por el Dashboard.
--
-- `on conflict (workspace_id) do update` requiere que workspace_id sea clave
-- primaria/unique (lo es en el schema de OdontoHelper).
-- ----------------------------------------------------------------------------
do $$
declare
  v_email     text := 'dr.nombre@clinica.com';
  v_password  text := 'CambiarEstaClave123!';
  v_full_name text := 'Dr. Nombre Apellido';

  v_user_id uuid;
  v_ws_id   text;
  v_now_ms  bigint := (extract(epoch from now()) * 1000)::bigint;
  v_trial_ms bigint := 7::bigint * 24 * 60 * 60 * 1000;
begin
  -- 1) Usuario de Auth (si no existe)
  select id into v_user_id
  from auth.users
  where lower(email) = lower(v_email)
  limit 1;

  if v_user_id is null then
    v_user_id := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000',
      v_user_id,
      'authenticated',
      'authenticated',
      lower(v_email),
      extensions.crypt(v_password, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_full_name),
      now(),
      now()
    );
  end if;

  -- 2) Identidad de email (necesaria para poder iniciar sesión con contraseña)
  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  )
  select
    gen_random_uuid(),
    v_user_id,
    v_user_id::text,
    jsonb_build_object(
      'sub', v_user_id::text,
      'email', lower(v_email),
      'email_verified', true,
      'phone_verified', false
    ),
    'email',
    now(), now(), now()
  where not exists (
    select 1
    from auth.identities
    where user_id = v_user_id and provider = 'email'
  );

  -- 3) Workspace (el trigger normalmente ya lo creó)
  select id into v_ws_id
  from public.workspaces
  where owner_id = v_user_id
  order by created_at
  limit 1;

  if v_ws_id is null then
    v_ws_id := 'ws_' || replace(v_user_id::text, '-', '');
  end if;

  insert into public.workspaces (id, owner_id, name, slug, created_at, updated_at)
  values (
    v_ws_id, v_user_id, 'Consultorio ' || v_full_name,
    'consultorio-' || substr(replace(v_user_id::text, '-', ''), 1, 8),
    v_now_ms, v_now_ms
  )
  on conflict (id) do nothing;

  insert into public.profiles (
    id, user_id, workspace_id, full_name, role, created_at, updated_at
  )
  values (
    'prof_' || replace(v_user_id::text, '-', ''),
    v_user_id, v_ws_id, v_full_name, 'owner', v_now_ms, v_now_ms
  )
  on conflict (user_id) do nothing;

  insert into public.clinic_professionals (
    id, workspace_id, full_name, specialty, role, agenda_color,
    can_view_finance, active, created_at, updated_at
  )
  values (
    'cprof_' || replace(v_user_id::text, '-', ''),
    v_ws_id, v_full_name, 'Odontología General', 'owner', '#0d9488',
    true, true, v_now_ms, v_now_ms
  )
  on conflict (id) do nothing;

  insert into public.settings (
    id, workspace_id, model_tier, noise_suppression, require_consent,
    auto_transcribe_on_stop, progressive_transcription, transcription_mode,
    theme, currency, calendar_feed_token, updated_at
  )
  values (
    'settings_' || v_ws_id, v_ws_id, 'balanced', false, true,
    false, true, 'dental', 'light', 'UYU',
    'ohcal_' || md5(random()::text || clock_timestamp()::text || v_ws_id)
      || substr(md5(v_ws_id), 1, 4),
    v_now_ms
  )
  on conflict (workspace_id) do nothing;

  -- 4) Suscripción indefinida
  insert into public.workspace_subscriptions (
    workspace_id, plan_tier, billing_cycle, status,
    trial_starts_at, trial_ends_at,
    current_period_start, current_period_end,
    last_payment_method, notes, created_at, updated_at
  )
  values (
    v_ws_id, 'base', 'annual', 'active',
    v_now_ms, v_now_ms + v_trial_ms,
    v_now_ms, null,
    'bank_transfer', 'Plan Profesional indefinido (admin)', v_now_ms, v_now_ms
  )
  on conflict (workspace_id) do update set
    plan_tier = 'base',
    billing_cycle = 'annual',
    status = 'active',
    current_period_end = null,
    pending_transfer_id = null,
    notes = 'Plan Profesional indefinido (admin)',
    updated_at = v_now_ms;

  raise notice 'Cuenta lista: % (workspace %)', v_email, v_ws_id;
end;
$$;


-- ----------------------------------------------------------------------------
-- Verificación: estado del consultorio y su suscripción
-- ----------------------------------------------------------------------------
select
  u.email                as cuenta,
  w.id                   as workspace,
  s.plan_tier            as plan,
  s.status               as estado,
  to_timestamp(s.current_period_end / 1000.0) as vence,
  case
    when s.status = 'active' and s.current_period_end is null
      then 'Sin vencimiento'
    else 'Con vencimiento'
  end                    as acceso
from auth.users u
join public.workspaces w on w.owner_id = u.id
left join public.workspace_subscriptions s on s.workspace_id = w.id
where lower(u.email) = lower('dr.nombre@clinica.com');