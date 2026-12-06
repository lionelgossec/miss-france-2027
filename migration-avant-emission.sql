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
