-- Potaro performance & tag-management migration
-- 1. Indexes for feed sorting and tag array filtering
create index if not exists idx_bookmarks_created_at_desc
  on public.bookmarks (created_at desc);

create index if not exists idx_bookmarks_tags_gin
  on public.bookmarks using gin (tags);

-- 2. Alter RLS policies in place to use (select auth.uid()) initplan caching
alter policy "authenticated can select" on public.bookmarks
  to authenticated
  using ((select auth.uid()) is not null);

alter policy "authenticated can insert" on public.bookmarks
  to authenticated
  with check ((select auth.uid()) is not null);

alter policy "authenticated can update" on public.bookmarks
  to authenticated
  using ((select auth.uid()) is not null)
  with check ((select auth.uid()) is not null);

alter policy "authenticated can delete" on public.bookmarks
  to authenticated
  using ((select auth.uid()) is not null);

-- 3. Harden set_updated_at search_path
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 4. Atomic bulk tag rename / merge / nest / delete RPC (SECURITY INVOKER)
create or replace function public.bulk_rename_tag(
  old_tag text,
  new_tag text default null,
  include_children boolean default true
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old text := btrim(coalesce(old_tag, ''));
  v_new text := btrim(coalesce(new_tag, ''));
  v_count integer := 0;
begin
  if v_old = '' then
    return 0;
  end if;

  if v_new = '' then
    -- Delete mode: remove matching tags
    update public.bookmarks b
    set tags = coalesce(
      (
        select array_agg(s.tag order by s.first_ord)
        from (
          select t.tag, min(t.ord) as first_ord
          from unnest(b.tags) with ordinality as t(tag, ord)
          where not (
            t.tag = v_old
            or (include_children and t.tag like v_old || '/%')
          )
          group by t.tag
        ) s
      ),
      '{}'::text[]
    )
    where exists (
      select 1
      from unnest(b.tags) as t(tag)
      where t.tag = v_old
        or (include_children and t.tag like v_old || '/%')
    );
  else
    -- Rename / merge / nest mode: rewrite matching tags and deduplicate
    update public.bookmarks b
    set tags = coalesce(
      (
        select array_agg(s.mapped_tag order by s.first_ord)
        from (
          select
            case
              when t.tag = v_old then v_new
              when include_children and t.tag like v_old || '/%'
                then v_new || substring(t.tag from char_length(v_old) + 1)
              else t.tag
            end as mapped_tag,
            min(t.ord) as first_ord
          from unnest(b.tags) with ordinality as t(tag, ord)
          group by mapped_tag
        ) s
      ),
      '{}'::text[]
    )
    where exists (
      select 1
      from unnest(b.tags) as t(tag)
      where t.tag = v_old
        or (include_children and t.tag like v_old || '/%')
    );
  end if;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.bulk_rename_tag(text, text, boolean) from public, anon;
grant execute on function public.bulk_rename_tag(text, text, boolean) to authenticated;
