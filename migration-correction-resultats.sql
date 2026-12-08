-- Mise à jour : correction du Top 15 / Top 5 par le maître du jeu.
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
