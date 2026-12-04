HELP = """Push an export directory to a Hugging Face dataset repo (HF_TOKEN, HF_REPO, e.g. user/no-llmit-hands).

  python upload.py --published-fingerprint   # print the schema fingerprint of the published card ("" when none)
  python upload.py --out out --tag-month     # make tag vYYYY.MM on the current state if this month has none
  python upload.py --out out --pull          # fetch the published hands/seats tables, so the card covers every day
  python upload.py --out out                 # upload one commit
  python upload.py --out out --dry-run       # list what would upload and which day folders would go, no network

A remote day folder is deleted only when that day was inside the window just exported
(out/.export-window) and the export wrote no hands for it.
"""

import argparse
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import card
from export import EXPORTED, TAGS, WINDOW

PULLED = ["day=*/hands.parquet", "day=*/seats.parquet", "prompt_versions.jsonl", "voided_per_day.jsonl"]
LOCAL_ONLY = [".cache/**", ".huggingface/**", EXPORTED, WINDOW, TAGS]


def files_to_upload(out):
    paths = (p.relative_to(out) for p in Path(out).rglob("*") if p.is_file())
    return sorted(str(p) for p in paths if p.parts[0] not in (".cache", ".huggingface", EXPORTED, WINDOW, TAGS))


def _lines(path):
    return path.read_text().split() if path.exists() else []


def days_to_delete(remote_files, window, exported):
    remote = {f.split("/", 1)[0][4:] for f in remote_files if f.startswith("day=") and "/" in f}
    return sorted(d for d in remote if d in set(window) and d not in set(exported))


def month_tag(now=None):
    now = now or datetime.now(timezone.utc)
    return f"v{now:%Y.%m}"


def tag_month(api, repo, out, now=None):
    refs = api.list_repo_refs(repo, repo_type="dataset")
    tags = sorted(t.name for t in refs.tags if t.name.startswith("v"))
    tag = month_tag(now)
    if tag not in tags and refs.branches:
        api.create_tag(repo, tag=tag, revision="main", repo_type="dataset",
                       tag_message=f"The dataset as it was before the first nightly update of {tag[1:]}")
        tags = sorted(tags + [tag])
    os.makedirs(out, exist_ok=True)
    Path(out, TAGS).write_text("".join(t + "\n" for t in tags))
    return tags


def published_fingerprint(repo, token):
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import EntryNotFoundError, RepositoryNotFoundError, RevisionNotFoundError

    try:
        path = hf_hub_download(repo, "README.md", repo_type="dataset", token=token)
    except (EntryNotFoundError, RepositoryNotFoundError, RevisionNotFoundError):
        return ""
    return card.published_fingerprint(Path(path).read_text())


def upload(api, repo, out):
    out = Path(out)
    exported, window = _lines(out / EXPORTED), _lines(out / WINDOW)
    remote = api.list_repo_files(repo, repo_type="dataset")
    gone = days_to_delete(remote, window, exported)
    patterns = [f"day={d}/*" for d in gone]
    message = f"Export {', '.join(exported)}" if exported else "Update dataset card"
    if gone:
        message += f"; remove {', '.join(gone)} (no hands left)"
    api.upload_folder(repo_id=repo, repo_type="dataset", folder_path=str(out), commit_message=message,
                      ignore_patterns=LOCAL_ONLY, delete_patterns=patterns or None)
    return gone


def main(argv=None, api=None):
    ap = argparse.ArgumentParser(description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--pull", action="store_true", help="download the published hands/seats Parquet into --out")
    ap.add_argument("--tag-month", action="store_true", help="tag the current state vYYYY.MM if this month has no tag")
    ap.add_argument("--published-fingerprint", action="store_true", help="print the published card's schema fingerprint")
    args = ap.parse_args(argv)
    token, repo = os.environ.get("HF_TOKEN"), os.environ.get("HF_REPO")
    if not args.out and not args.published_fingerprint:
        ap.error("--out is required")

    if args.dry_run:
        files = files_to_upload(args.out)
        size = sum(os.path.getsize(os.path.join(args.out, f)) for f in files)
        print(f"Would upload {len(files)} files ({size / 1e6:.1f} MB) to {repo or '<HF_REPO unset>'}:")
        print("\n".join(f"  {f}" for f in files))
        window = _lines(Path(args.out, WINDOW))
        print(f"Would delete remote day folders inside {len(window)} exported day(s) that now have no hands")
        return
    if not token or not repo:
        sys.exit("Set HF_TOKEN and HF_REPO, or pass --dry-run.")
    if args.published_fingerprint:
        print(published_fingerprint(repo, token))
        return

    if api is None:
        from huggingface_hub import HfApi
        api = HfApi(token=token)
    api.create_repo(repo, repo_type="dataset", exist_ok=True)
    if args.tag_month:
        print(f"tags: {', '.join(tag_month(api, repo, args.out)) or 'none'}")
        return
    if args.pull:
        from huggingface_hub import snapshot_download
        snapshot_download(repo, repo_type="dataset", token=token, local_dir=args.out, allow_patterns=PULLED)
        return
    gone = upload(api, repo, args.out)
    print(f"Uploaded {args.out} to https://huggingface.co/datasets/{repo}"
          + (f"; removed {', '.join(gone)}" if gone else ""))


if __name__ == "__main__":
    main()
