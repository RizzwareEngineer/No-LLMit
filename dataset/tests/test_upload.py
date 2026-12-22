from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

import upload
from export import EXPORTED, TAGS, WINDOW


class FakeApi:
    def __init__(self, files=(), tags=(), branches=("main",)):
        self.files, self.tags, self.branches = list(files), list(tags), list(branches)
        self.calls = []

    def create_repo(self, repo, **kw):
        self.calls.append(("create_repo", repo))

    def list_repo_files(self, repo, repo_type=None):
        return list(self.files)

    def upload_folder(self, **kw):
        self.calls.append(("upload_folder", kw))

    def list_repo_refs(self, repo, repo_type=None):
        return SimpleNamespace(tags=[SimpleNamespace(name=t) for t in self.tags],
                               branches=[SimpleNamespace(name=b) for b in self.branches])

    def create_tag(self, repo, tag, revision=None, repo_type=None, tag_message=None):
        self.calls.append(("create_tag", tag, revision))
        self.tags.append(tag)


REMOTE = ["README.md", "day=2026-11-01/hands.parquet", "day=2026-11-02/hands.parquet",
          "day=2026-11-02/decisions.parquet", "day=2026-11-03/hands.parquet", "day=2026-11-04/hands.parquet"]


def test_a_day_is_deleted_only_inside_the_window_and_only_when_it_has_no_hands():
    window = ["2026-11-02", "2026-11-03", "2026-11-04"]
    assert upload.days_to_delete(REMOTE, window, ["2026-11-03", "2026-11-04"]) == ["2026-11-02"]
    assert upload.days_to_delete(REMOTE, window, window) == []
    assert upload.days_to_delete(REMOTE, ["2026-11-03"], ["2026-11-03"]) == []
    assert upload.days_to_delete(REMOTE, [], []) == []
    assert upload.days_to_delete(REMOTE, ["2026-11-01"], []) == ["2026-11-01"]


def exported_dir(tmp_path, exported, window):
    out = tmp_path / "out"
    (out / "day=2026-11-03").mkdir(parents=True)
    (out / "day=2026-11-03" / "hands.parquet").write_text("x")
    (out / "README.md").write_text("card")
    (out / EXPORTED).write_text("\n".join(exported) + "\n")
    (out / WINDOW).write_text("\n".join(window) + "\n")
    return out


def test_upload_sends_one_commit_that_deletes_the_emptied_day(tmp_path, monkeypatch):
    out = exported_dir(tmp_path, ["2026-11-03"], ["2026-11-02", "2026-11-03"])
    api = FakeApi(REMOTE)
    monkeypatch.setenv("HF_TOKEN", "t")
    monkeypatch.setenv("HF_REPO", "o/r")
    upload.main(["--out", str(out)], api=api)
    (name, kw), = [c for c in api.calls if c[0] == "upload_folder"]
    assert kw["delete_patterns"] == ["day=2026-11-02/*"]
    assert kw["repo_id"] == "o/r" and kw["repo_type"] == "dataset" and kw["folder_path"] == str(out)
    assert EXPORTED in kw["ignore_patterns"] and WINDOW in kw["ignore_patterns"] and TAGS in kw["ignore_patterns"]
    assert "remove 2026-11-02" in kw["commit_message"]


def test_the_first_run_of_a_month_tags_the_state_before_its_commit(tmp_path, monkeypatch):
    api = FakeApi(tags=["v2026.11"])
    now = datetime(2026, 12, 2, 9, 17, tzinfo=timezone.utc)
    assert upload.tag_month(api, "o/r", str(tmp_path), now) == ["v2026.11", "v2026.12"]
    assert ("create_tag", "v2026.12", "main") in api.calls
    assert (tmp_path / TAGS).read_text().split() == ["v2026.11", "v2026.12"]
    api.calls.clear()
    assert upload.tag_month(api, "o/r", str(tmp_path), now) == ["v2026.11", "v2026.12"]
    assert api.calls == []
    empty = FakeApi(branches=())
    assert upload.tag_month(empty, "o/r", str(tmp_path), now) == [] and empty.calls == []
    cli = FakeApi(tags=[])
    monkeypatch.setenv("HF_TOKEN", "t")
    monkeypatch.setenv("HF_REPO", "o/r")
    upload.main(["--out", str(tmp_path), "--tag-month"], api=cli)
    assert [c[0] for c in cli.calls] == ["create_repo", "create_tag"]


def test_upload_needs_a_token_except_for_a_dry_run(tmp_path, monkeypatch, capsys):
    out = exported_dir(tmp_path, ["2026-11-03"], ["2026-11-03"])
    monkeypatch.delenv("HF_TOKEN", raising=False)
    upload.main(["--out", str(out), "--dry-run"])
    printed = capsys.readouterr().out
    assert "README.md" in printed and "day=2026-11-03/hands.parquet" in printed
    assert EXPORTED not in printed and WINDOW not in printed
    with pytest.raises(SystemExit):
        upload.main(["--out", str(out)], api=FakeApi())
    monkeypatch.setenv("HF_REPO", "o/r")
    api = FakeApi()
    with pytest.raises(SystemExit, match="Set HF_TOKEN and HF_REPO"):
        upload.main(["--out", str(out)], api=api)
    monkeypatch.delenv("HF_REPO")
    monkeypatch.setenv("HF_TOKEN", "t")
    with pytest.raises(SystemExit, match="Set HF_TOKEN and HF_REPO"):
        upload.main(["--out", str(out)], api=api)
    assert api.calls == []
