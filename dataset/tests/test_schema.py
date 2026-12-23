import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

MIGRATIONS = sorted((Path(__file__).parents[2] / "supabase" / "migrations").glob("*.sql"))
URL = os.environ.get("PG_TEST_URL")

pytestmark = pytest.mark.skipif(not URL or not shutil.which("psql"), reason="needs PG_TEST_URL and psql")

BOOTSTRAP = """
drop schema if exists public cascade;
create schema public;
do $$ begin
  create role anon; exception when duplicate_object then null; end $$;
do $$ begin
  create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin
  create role service_role; exception when duplicate_object then null; end $$;
"""


def psql(sql=None, file=None):
    args = ["psql", URL, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"]
    args += ["-f", str(file)] if file else ["-c", sql]
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()


def hand(table_id, key, n=1):
    h = {"schema": 3, "hand_id": f"{table_id}-{n:06d}", "table_id": table_id, "hand_number": n,
         "started_at": "2026-11-27T12:00:00Z", "ended_at": "2026-11-27T12:01:00Z",
         "config": {"small_blind": 1, "big_blind": 2, "prompt_version": "v1"}}
    if key:
        h["table_key"] = key
    return h


NEW = [m for m in MIGRATIONS if m.name.startswith("20261202000000")]
OLD = [m for m in MIGRATIONS if m.name < "20261202000000"]


def lit(v):
    return "'" + json.dumps(v).replace("'", "''") + "'::jsonb"


def text(v):
    return "null" if v is None else "'" + v.replace("'", "''") + "'"


def fresh(migrations):
    psql(BOOTSTRAP)
    for m in migrations:
        psql(file=m)


def save(h, prompts, system_prompt, settings):
    mine = [p for p in prompts if p["prompt_id"].startswith(h["hand_id"] + "-")]
    psql(f"select public.save_hand(p_hand => {lit(h)}, p_prompts => {lit(mine)}, "
         f"p_system_prompt => {text(system_prompt)}, p_settings => {lit(settings) if settings is not None else 'null'})")


def test_the_migration_is_additive_and_the_running_engines_call_still_works():
    assert len(NEW) == 1
    fresh(OLD)
    old = hand("tbl_old", "1-2-100bb")
    old_prompts = [{"prompt_id": old["hand_id"] + "-01", "n": 1, "prompt": "P", "raw_reply": "A", "retry_prompt": "F"}]
    psql(f"select public.save_hand(p_hand => {lit(old)}, p_prompts => {lit(old_prompts)}, p_system_prompt => 'S')")
    for _ in range(2):
        psql(file=NEW[0])
    later = hand("tbl_old", "1-2-100bb", 2)
    psql(f"select public.save_hand(p_hand => {lit(later)}, p_prompts => '[]'::jsonb, p_system_prompt => 'S')")
    assert psql("select count(*) from public.hands") == "2"
    assert psql("select raw_reply || '|' || retry_prompt || '|' || coalesce(attempts::text, '-') from public.decision_prompts") == "A|F|-"
    assert psql("select system_prompt || '|' || coalesce(settings::text, '-') from public.system_prompts") == "S|-"
    assert psql("select count(*) from pg_proc where proname = 'save_hand'") == "1"
    assert psql("select pg_get_function_identity_arguments('public.save_hand'::regproc)") == "p_hand jsonb, p_prompts jsonb, p_system_prompt text, p_settings jsonb"


def test_only_the_service_role_may_save():
    fresh(MIGRATIONS)
    grants = psql("select grantee from information_schema.routine_privileges where routine_name = 'save_hand' order by grantee").split()
    assert "service_role" in grants and not {"anon", "authenticated", "PUBLIC"} & set(grants)


def test_a_hand_and_its_decision_prompts_move_to_the_voided_tables_column_for_column():
    from conftest import scripted as fixtures
    fresh(MIGRATIONS)
    psql(f"select public.save_hand(p_hand => {lit(hand('tbl_void', '1-2-100bb'))}, p_prompts => '[]'::jsonb, p_system_prompt => 'S')")
    psql("insert into public.hands_voided select * from public.hands")
    assert psql("select count(*) from public.hands_voided") == "1"
    hands, prompts, systems = fixtures()
    save(hands[0], prompts, systems[0]["system_prompt"], systems[0]["settings"])
    psql("insert into public.decision_prompts_voided select * from public.decision_prompts")
    rows = "select coalesce(json_agg(to_jsonb(t) order by prompt_id), '[]') from public.{} t"
    moved, kept = json.loads(psql(rows.format("decision_prompts_voided"))), json.loads(psql(rows.format("decision_prompts")))
    assert len(moved) == 10 and moved == kept
    assert any(r["retry_prompt"] for r in moved) and all(r["attempts"] for r in moved)


def test_hands_and_prompts_saved_by_save_hand_come_back_whole_and_export_like_the_engine_files(tmp_path):
    import export
    from conftest import read, scripted as fixtures
    from schema import DAY_TABLES
    fresh(MIGRATIONS)
    hands, prompts, systems = fixtures()
    for h in hands:
        save(h, prompts, systems[0]["system_prompt"], systems[0]["settings"])
    docs = json.loads(psql("select coalesce(json_agg(doc order by hand_id), '[]') from public.hands"))
    rows = json.loads(psql("select json_agg(json_build_object('prompt_id', prompt_id, 'n', n, 'prompt', prompt, "
                           "'raw_reply', raw_reply, 'retry_prompt', retry_prompt, 'attempts', attempts) order by prompt_id) "
                           "from public.decision_prompts"))
    saved = json.loads(psql("select json_agg(json_build_object('prompt_version', prompt_version, "
                            "'system_prompt', system_prompt, 'settings', settings)) from public.system_prompts"))
    assert docs == hands
    assert rows == [{"retry_prompt": None, **p} for p in prompts]
    assert saved == systems
    from_db, from_files = tmp_path / "db", tmp_path / "files"
    export.export(docs, rows, export.known_systems(str(from_db), saved), str(from_db))
    export.export(hands, prompts, export.known_systems(str(from_files), systems), str(from_files))
    for name in DAY_TABLES:
        assert read(from_db, name) == read(from_files, name), name
    assert len(read(from_db, "attempts")) > 0
