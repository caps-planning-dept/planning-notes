-- 신청폼 탭의 조 편성(MT, 개강총회, 세미나 등)
-- 1. 분류 기준(team_criteria)은 신청폼 질문 id 목록이다. null이면 아직 조 편성을 시작하지 않았고,
--    빈 목록이면 분류 없이 한 묶음으로 편성한다.
-- 2. 조는 분류 값(category, 예: {"질문 id": "12월 6일"})마다 따로 만든다. 한 사람은 분류마다 한 조에 들어간다.
-- 3. 권한은 응답과 같다(신청폼 열람자만 보고 고친다).
-- 더하기만 하는 변경이다.

alter table public.form_settings
  add column team_criteria jsonb
    check (team_criteria is null or (jsonb_typeof(team_criteria) = 'array' and jsonb_array_length(team_criteria) <= 10));

grant update (team_criteria) on public.form_settings to authenticated;

create table public.form_teams (
  id uuid primary key default gen_random_uuid(),
  tab_id uuid not null references public.tabs (id) on delete cascade,
  category jsonb not null default '{}'::jsonb
    check (jsonb_typeof(category) = 'object' and octet_length(category::text) <= 3000),
  name text not null default '' check (char_length(name) <= 100),
  note text not null default '' check (char_length(note) <= 50),
  response_ids uuid[] not null default '{}' check (cardinality(response_ids) <= 2000),
  leader_response_id uuid,
  created_at timestamptz not null default now()
);
create index form_teams_tab_id_idx on public.form_teams (tab_id);

alter table public.form_teams enable row level security;

grant select, insert, update, delete on public.form_teams to authenticated;

create policy "열람자는 신청폼 조를 본다" on public.form_teams
  for select to authenticated using (private.can_see_tab(tab_id));
create policy "열람자는 신청폼 조를 만든다" on public.form_teams
  for insert to authenticated with check (private.can_see_tab(tab_id));
create policy "열람자는 신청폼 조를 고친다" on public.form_teams
  for update to authenticated
  using (private.can_see_tab(tab_id))
  with check (private.can_see_tab(tab_id));
create policy "열람자는 신청폼 조를 지운다" on public.form_teams
  for delete to authenticated using (private.can_see_tab(tab_id));

alter publication supabase_realtime add table public.form_teams;
