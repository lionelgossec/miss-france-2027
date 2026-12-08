-- Pronostics Miss France 2027 : schéma Supabase
-- À coller une seule fois dans Supabase > SQL Editor > New query, puis "Run".
-- Toutes les opérations passent par des fonctions : les tables ne sont pas
-- lisibles directement avec la clé publique, ce qui garde les pronos cachés
-- tant qu'une manche est ouverte.

create extension if not exists pgcrypto with schema extensions;

-- Phases : 1 = manche 1 ouverte (top 15), 2 = manche 1 fermée,
--          3 = manche 2 ouverte (top 5),  4 = manche 2 fermée,
--          5 = manche 3 ouverte (gagnante), 6 = manche 3 fermée, 7 = terminé
create table if not exists public.game (
  id          int primary key default 1 check (id = 1),
  code_hash   text not null,
  phase       int  not null default 1 check (phase between 1 and 7),
  master_id   uuid,
  res_top15   int[] not null default '{}',
  res_top5    int[] not null default '{}',
  res_winner  int,
  updated_at  timestamptz not null default now()
);

create table if not exists public.players (
  id         uuid primary key default gen_random_uuid(),
  prenom     text not null,
  pin_hash   text not null,
  token      uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create unique index if not exists players_prenom_uniq on public.players (lower(prenom));

create table if not exists public.picks (
  player_id  uuid not null references public.players(id) on delete cascade,
  round      int  not null check (round between 1 and 3),
  ids        int[] not null,
  updated_at timestamptz not null default now(),
  primary key (player_id, round)
);

alter table public.game    enable row level security;
alter table public.players enable row level security;
alter table public.picks   enable row level security;
revoke all on public.game, public.players, public.picks from anon, authenticated;

-- ---------- fonctions internes ----------

create or replace function public._me(p_token uuid)
returns public.players language sql stable security definer set search_path = public as $$
  select * from public.players where token = p_token
$$;

create or replace function public._need(p_cond boolean, p_msg text)
returns void language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception '%', p_msg using errcode = 'P0001'; end if;
end $$;

create or replace function public._clean_ids(p_ids int[])
returns int[] language sql immutable as $$
  select coalesce(array_agg(distinct x order by x), '{}') from unnest(p_ids) x where x is not null
$$;

create or replace function public._expected(p_round int)
returns int language sql immutable as $$
  select case p_round when 1 then 15 when 2 then 5 else 1 end
$$;

-- choix autorisés pour une manche
create or replace function public._allowed(p_round int)
returns int[] language sql stable security definer set search_path = public as $$
  select case p_round
    when 1 then (select array_agg(g) from generate_series(1, 31) g)
    when 2 then (select res_top15 from public.game where id = 1)
    else        (select res_top5  from public.game where id = 1)
  end
$$;

-- ---------- fonctions appelées par la page ----------

create or replace function public.mf_create_game(p_code text, p_prenom text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_p public.players;
begin
  perform _need(not exists (select 1 from game), 'Une partie existe déjà.');
  perform _need(p_code ~ '^[0-9]{4}$', 'Le code de partie doit faire 4 chiffres.');
  perform _need(p_pin ~ '^[0-9]{4}$', 'Ton code perso doit faire 4 chiffres.');
  perform _need(length(trim(p_prenom)) between 1 and 30, 'Prénom invalide.');
  insert into players (prenom, pin_hash) values (trim(p_prenom), crypt(p_pin, gen_salt('bf')))
    returning * into v_p;
  insert into game (code_hash, master_id) values (crypt(p_code, gen_salt('bf')), v_p.id);
  return json_build_object('token', v_p.token);
end $$;

create or replace function public.mf_join(p_code text, p_prenom text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_g public.game; v_p public.players;
begin
  select * into v_g from game where id = 1;
  perform _need(v_g.id is not null, 'Aucune partie pour le moment.');
  perform _need(v_g.code_hash = crypt(coalesce(p_code, ''), v_g.code_hash), 'Code de partie incorrect.');
  perform _need(p_pin ~ '^[0-9]{4}$', 'Ton code perso doit faire 4 chiffres.');
  perform _need(length(trim(p_prenom)) between 1 and 30, 'Prénom invalide.');
  select * into v_p from players where lower(prenom) = lower(trim(p_prenom));
  if v_p.id is null then
    insert into players (prenom, pin_hash) values (trim(p_prenom), crypt(p_pin, gen_salt('bf')))
      returning * into v_p;
  else
    perform _need(v_p.pin_hash = crypt(p_pin, v_p.pin_hash),
      'Ce prénom est déjà pris et le code perso ne correspond pas.');
  end if;
  return json_build_object('token', v_p.token);
end $$;

create or replace function public.mf_state(p_token uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_g public.game; v_me public.players;
begin
  select * into v_g from game where id = 1;
  if v_g.id is null then return json_build_object('exists', false); end if;
  v_me := _me(p_token);
  if v_me.id is null then return json_build_object('exists', true, 'auth', false); end if;
  return json_build_object(
    'exists', true, 'auth', true,
    'phase', v_g.phase,
    'master_id', v_g.master_id,
    'me', v_me.id,
    'results', json_build_object('top15', v_g.res_top15, 'top5', v_g.res_top5, 'winner', v_g.res_winner),
    'players', coalesce((select json_agg(json_build_object('id', id, 'prenom', prenom) order by created_at) from players), '[]'),
    -- pronos visibles : les siens, et ceux de tous pour les manches fermées
    'picks', coalesce((
      select json_agg(json_build_object('player', player_id, 'round', round, 'ids', ids))
      from picks
      where player_id = v_me.id or v_g.phase >= round * 2
    ), '[]'),
    -- qui a déjà validé (sans dévoiler les choix)
    'submitted', coalesce((
      select json_agg(json_build_object('player', player_id, 'round', round)) from picks
    ), '[]')
  );
end $$;

create or replace function public.mf_submit(p_token uuid, p_round int, p_ids int[])
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game; v_me public.players; v_ids int[];
begin
  v_me := _me(p_token);
  perform _need(v_me.id is not null, 'Session expirée, reconnecte-toi.');
  select * into v_g from game where id = 1;
  perform _need(v_g.phase = p_round * 2 - 1, 'Cette manche est fermée.');
  v_ids := _clean_ids(p_ids);
  perform _need(cardinality(v_ids) = _expected(p_round),
    format('Il faut choisir exactement %s candidate(s).', _expected(p_round)));
  perform _need(v_ids <@ _allowed(p_round), 'Choix non autorisé pour cette manche.');
  insert into picks (player_id, round, ids) values (v_me.id, p_round, v_ids)
    on conflict (player_id, round) do update set ids = excluded.ids, updated_at = now();
  return json_build_object('ok', true);
end $$;

create or replace function public._master(p_token uuid)
returns public.game language plpgsql security definer set search_path = public as $$
declare v_g public.game; v_me public.players;
begin
  v_me := _me(p_token);
  select * into v_g from game where id = 1;
  perform _need(v_me.id is not null and v_g.master_id = v_me.id, 'Réservé au maître du jeu.');
  return v_g;
end $$;

-- fermer la manche ouverte (fige les pronos)
create or replace function public.mf_close(p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game;
begin
  v_g := _master(p_token);
  perform _need(v_g.phase in (1, 3, 5), 'Aucune manche ouverte.');
  update game set phase = phase + 1, updated_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- rouvrir une manche fermée tant que ses résultats ne sont pas saisis
create or replace function public.mf_reopen(p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game;
begin
  v_g := _master(p_token);
  perform _need(v_g.phase in (2, 4, 6), 'Aucune manche à rouvrir.');
  update game set phase = phase - 1, updated_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- saisir les résultats officiels de la manche fermée, puis ouvrir la suivante
create or replace function public.mf_results(p_token uuid, p_ids int[])
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game; v_round int; v_ids int[];
begin
  v_g := _master(p_token);
  -- la gagnante peut être corrigée après la fin
  perform _need(v_g.phase in (2, 4, 6, 7), 'Ferme d''abord la manche en cours.');
  v_round := case when v_g.phase = 7 then 3 else v_g.phase / 2 end;
  v_ids := _clean_ids(p_ids);
  perform _need(cardinality(v_ids) = _expected(v_round),
    format('Il faut sélectionner exactement %s candidate(s).', _expected(v_round)));
  perform _need(v_ids <@ _allowed(v_round), 'Sélection incohérente avec la manche précédente.');
  update game set
    res_top15  = case when v_round = 1 then v_ids else res_top15 end,
    res_top5   = case when v_round = 2 then v_ids else res_top5 end,
    res_winner = case when v_round = 3 then v_ids[1] else res_winner end,
    phase      = case when phase = 7 then 7 else phase + 1 end,
    updated_at = now()
  where id = 1;
  return json_build_object('ok', true);
end $$;

create or replace function public.mf_set_master(p_token uuid, p_player uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform _master(p_token);
  perform _need(exists (select 1 from players where id = p_player), 'Joueur inconnu.');
  update game set master_id = p_player, updated_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- remise à zéro après la partie test : efface pronos et résultats,
-- et si demandé tous les autres joueurs (le maître du jeu reste)
create or replace function public.mf_reset(p_token uuid, p_drop_players boolean)
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game;
begin
  v_g := _master(p_token);
  delete from picks where true;
  if p_drop_players then delete from players where id <> v_g.master_id; end if;
  update game set phase = 1, res_top15 = '{}', res_top5 = '{}', res_winner = null, updated_at = now()
    where id = 1;
  return json_build_object('ok', true);
end $$;

-- changer le code de partie (par ex. après la partie test)
create or replace function public.mf_set_code(p_token uuid, p_code text)
returns json language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _master(p_token);
  perform _need(p_code ~ '^[0-9]{4}$', 'Le code de partie doit faire 4 chiffres.');
  update game set code_hash = crypt(p_code, gen_salt('bf')), updated_at = now() where id = 1;
  return json_build_object('ok', true);
end $$;

-- seules les fonctions mf_* sont appelables depuis la page
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.mf_create_game(text, text, text), public.mf_join(text, text, text),
  public.mf_state(uuid), public.mf_submit(uuid, int, int[]), public.mf_close(uuid),
  public.mf_reopen(uuid), public.mf_results(uuid, int[]), public.mf_set_master(uuid, uuid),
  public.mf_reset(uuid, boolean), public.mf_set_code(uuid, text)
to anon, authenticated;

-- ===== Mise à jour « Avant l'émission » (incluse ici pour une installation neuve) =====
-- Mise à jour : mode « Avant l'émission » (top 5 ⭐ et gagnante 👑 de départ).
-- À coller une fois dans Supabase > SQL Editor > New query, puis "Run".
-- Les pronos déjà enregistrés sont conservés. Rejouer ce script ne casse rien.
-- Manches internes : 4 = top 5 de départ, 5 = gagnante de départ (saisis pendant la manche 1).

alter table public.picks drop constraint if exists picks_round_check;
alter table public.picks add constraint picks_round_check check (round between 1 and 5);

-- pronos de départ visibles par tous dès la fermeture de la manche 1
create or replace function public.mf_state(p_token uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_g public.game; v_me public.players;
begin
  select * into v_g from game where id = 1;
  if v_g.id is null then return json_build_object('exists', false); end if;
  v_me := _me(p_token);
  if v_me.id is null then return json_build_object('exists', true, 'auth', false); end if;
  return json_build_object(
    'exists', true, 'auth', true,
    'phase', v_g.phase,
    'master_id', v_g.master_id,
    'me', v_me.id,
    'results', json_build_object('top15', v_g.res_top15, 'top5', v_g.res_top5, 'winner', v_g.res_winner),
    'players', coalesce((select json_agg(json_build_object('id', id, 'prenom', prenom) order by created_at) from players), '[]'),
    'picks', coalesce((
      select json_agg(json_build_object('player', player_id, 'round', round, 'ids', ids))
      from picks
      where player_id = v_me.id or v_g.phase >= (case when round > 3 then 2 else round * 2 end)
    ), '[]'),
    'submitted', coalesce((
      select json_agg(json_build_object('player', player_id, 'round', round)) from picks
    ), '[]')
  );
end $$;

-- pronos de départ : top 5 parmi ses 15, gagnante parmi ses 5 ; tableaux vides = pas de prono de départ
create or replace function public.mf_submit_early(p_token uuid, p_top5 int[], p_winner int)
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game; v_me public.players; v_15 int[]; v_5 int[];
begin
  v_me := _me(p_token);
  perform _need(v_me.id is not null, 'Session expirée, reconnecte-toi.');
  select * into v_g from game where id = 1;
  perform _need(v_g.phase = 1, 'Les pronos d''avant-émission sont fermés.');
  select ids into v_15 from picks where player_id = v_me.id and round = 1;
  v_5 := _clean_ids(coalesce(p_top5, '{}'));
  delete from picks where player_id = v_me.id and round in (4, 5);
  if cardinality(v_5) = 0 then
    perform _need(p_winner is null, 'Choisis d''abord ton top 5 de départ.');
    return json_build_object('ok', true);
  end if;
  perform _need(v_15 is not null, 'Valide d''abord ton top 15.');
  perform _need(cardinality(v_5) = 5, 'Le top 5 de départ doit compter 5 candidates.');
  perform _need(v_5 <@ v_15, 'Le top 5 de départ doit être choisi parmi tes 15.');
  insert into picks (player_id, round, ids) values (v_me.id, 4, v_5);
  if p_winner is not null then
    perform _need(p_winner = any (v_5), 'La gagnante de départ doit être dans ton top 5.');
    insert into picks (player_id, round, ids) values (v_me.id, 5, array[p_winner]);
  end if;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.mf_submit_early(uuid, int[], int) from public;
grant execute on function public.mf_submit_early(uuid, int[], int) to anon, authenticated;

-- ===== Mise à jour « Correction des résultats » (7 déc.) =====
-- Le maître du jeu peut corriger après coup un Top 15 ou un Top 5 déjà validé.
-- À coller une fois dans Supabase > SQL Editor > New query, puis "Run". Rejouer ce script ne casse rien.
create or replace function public.mf_fix_results(p_token uuid, p_round int, p_ids int[])
returns json language plpgsql security definer set search_path = public as $$
declare v_g public.game; v_ids int[];
begin
  v_g := _master(p_token);
  perform _need(p_round in (1, 2), 'Seuls le Top 15 et le Top 5 se corrigent ici.');
  perform _need(v_g.phase > p_round * 2, 'Ce résultat n''a pas encore été saisi.');
  v_ids := _clean_ids(p_ids);
  perform _need(cardinality(v_ids) = _expected(p_round),
    format('Il faut sélectionner exactement %s candidate(s).', _expected(p_round)));
  if p_round = 1 then
    perform _need(cardinality(v_g.res_top5) = 0 or v_g.res_top5 <@ v_ids,
      'Le Top 5 déjà saisi doit rester dans le Top 15 : corrige d''abord le Top 5.');
    update game set res_top15 = v_ids, updated_at = now() where id = 1;
  else
    perform _need(v_ids <@ v_g.res_top15, 'Le Top 5 doit être choisi dans le Top 15.');
    perform _need(v_g.res_winner is null or v_g.res_winner = any (v_ids),
      'La gagnante doit rester dans le Top 5 : corrige d''abord la gagnante.');
    update game set res_top5 = v_ids, updated_at = now() where id = 1;
  end if;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.mf_fix_results(uuid, int, int[]) from public;
grant execute on function public.mf_fix_results(uuid, int, int[]) to anon, authenticated;
