"""Small, dependency-free CI path classifier and fail-closed required gates."""
import argparse
import json
import os
from pathlib import PurePosixPath
import subprocess
import tempfile

_GIT_HOME = tempfile.TemporaryDirectory(prefix='sm95-ci-git-home-')

PARSER_GATED_WORKERS = frozenset({"integration-parser", "integration-docling"})
INTEGRATION_GATED_WORKERS = frozenset({
    "integration-shard-1",
    "integration-shard-2",
    "integration-shard-3",
    "integration-shard-4",
    "integration-docling",
})


def git_environment():
    env = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    env.update(HOME=_GIT_HOME.name, XDG_CONFIG_HOME=_GIT_HOME.name,
               GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_SYSTEM='/dev/null',
               GIT_TEMPLATE_DIR='', GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='core.hooksPath', GIT_CONFIG_VALUE_0='/dev/null')
    return env


def git(*args):
    return subprocess.check_output(["git", *args], env=git_environment())


def allowed_doc(path):
    p = PurePosixPath(path)
    # These documents are inputs to plan, tooling, or deployment contracts.
    # Whitespace-only checks must never replace their real consumer checks.
    if path.startswith(("docs/superpowers/", "docs/archive/superpowers/", "docs/quality/")) or path in {
        "docs/operations/ci.md", "docs/operations/cloud-deployment.md",
    }:
        return False
    # Skill instructions under .agents/skills/**/*.md are pure Markdown docs;
    # helper/hook scripts or JSON configs under skills must always run full CI.
    if path.startswith(".agents/skills/") and p.suffix == ".md":
        return "scripts" not in p.parts[2:]
    return (
        path == "README.md"
        or (path.startswith("docs/") and p.suffix in {".md", ".txt"})
    ) and p.name not in {"AGENTS.md", "STATUS.md"}


def is_parser_path(path):
    return (
        path.startswith((
            "services/parser/",
            "apps/worker/src/parsers/",
            "scripts/ci/install-parser",
            "tests/integration/opening-parse",
        ))
        or path in {".github/workflows/ci.yml", "package.json", "package-lock.json"}
    )


def is_frontend_ui_only_path(path):
    if allowed_doc(path):
        return True
    if path.startswith("apps/web/src/features/opening/server/"):
        return False
    return path.startswith((
        "apps/web/src/features/",
        "apps/web/src/components/",
        "apps/web/public/",
        "packages/ui/",
    ))


def changed_paths(base, head):
    # NUL records preserve spaces/newlines. Both sides of renames must qualify.
    fields = git("diff", "--name-status", "-z", "--find-renames", base, head).decode().split("\0")
    paths = []
    i = 0
    while i < len(fields) - 1:
        status = fields[i]
        count = 2 if status.startswith(("R", "C")) else 1
        if status[0] not in "AMDRC":
            return []  # Type changes and unknown statuses must run full CI.
        paths.extend(fields[i + 1:i + 1 + count])
        i += 1 + count
    return paths


def has_only_regular_files(base, head, paths):
    # A newly added/deleted symlink can otherwise masquerade as a safe path.
    for revision in (base, head):
        entries = git("ls-tree", "-rz", revision, "--", *paths).split(b"\0")
        if any(entry and not entry.startswith(b"100644 ") for entry in entries):
            return False
    return True


def docs_only(base, head):
    paths = changed_paths(base, head)
    if not paths or not all(allowed_doc(p) for p in paths):
        return False
    return has_only_regular_files(base, head, paths)


def classify_changes(base, head):
    # Manual runs / initial pushes intentionally take the full path. Invalid
    # nonempty SHAs fail the job rather than silently authorizing a fast path.
    if not base or not head or set(base) == {"0"}:
        return {"docs_only": False, "run_parser": True, "run_integration": True}
    paths = changed_paths(base, head)
    if not paths or not has_only_regular_files(base, head, paths):
        return {"docs_only": False, "run_parser": True, "run_integration": True}
    if all(allowed_doc(p) for p in paths):
        return {"docs_only": True, "run_parser": False, "run_integration": False}
    run_parser = any(is_parser_path(p) for p in paths)
    run_integration = not all(is_frontend_ui_only_path(p) for p in paths)
    return {
        "docs_only": False,
        "run_parser": run_parser,
        "run_integration": run_integration,
    }


def require_success(needs, name):
    if needs.get(name, {}).get("result") != "success":
        raise ValueError(f"Required job {name} did not succeed")


def require_skipped_or_success(needs, name):
    if needs.get(name, {}).get("result") not in {"skipped", "success"}:
        raise ValueError(f"Required job {name} did not succeed")


def _parse_optional_bool_output(outputs, key, default="true"):
    val = outputs.get(key, default)
    if val not in ("true", "false"):
        raise ValueError(f"Invalid classifier output for {key}")
    return val == "true"


def check_gate(needs, workers, is_draft=False):
    require_success(needs, "changes")
    outputs = needs["changes"].get("outputs", {})
    mode = outputs.get("docs_only")
    if mode == "true":
        require_success(needs, "docs")
    elif mode == "false":
        if is_draft:
            require_success(needs, "fast-draft-check")
            raise ValueError("Draft fast-draft-check passed. Mark the PR Ready for Review "
                             "to run the full CI required for merge.")
        run_parser = _parse_optional_bool_output(outputs, "run_parser", default="true")
        run_integration = _parse_optional_bool_output(outputs, "run_integration", default="true")
        for name in workers:
            skip_for_parser = name in PARSER_GATED_WORKERS and not run_parser
            skip_for_integration = name in INTEGRATION_GATED_WORKERS and not run_integration
            if skip_for_parser or skip_for_integration:
                require_skipped_or_success(needs, name)
            else:
                require_success(needs, name)
    else:
        raise ValueError("Missing or invalid classification output")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["classify", "docs", "gate"])
    parser.add_argument("workers", nargs="*")
    args = parser.parse_args()
    if args.mode == "gate":
        if not args.workers:
            raise ValueError("No required workers configured")
        draft = os.environ.get("CI_IS_DRAFT")
        if draft not in ("true", "false"):
            raise ValueError("CI_IS_DRAFT must be 'true' or 'false'")
        check_gate(json.loads(os.environ["CI_NEEDS"]), args.workers, is_draft=draft == "true")
        print("Required CI gate passed")
        return
    base, head = os.environ.get("DIFF_BASE", ""), os.environ.get("DIFF_HEAD", "")
    if args.mode == "classify":
        classified = classify_changes(base, head)
        lines = [
            f"docs_only={str(classified['docs_only']).lower()}",
            f"run_parser={str(classified['run_parser']).lower()}",
            f"run_integration={str(classified['run_integration']).lower()}",
        ]
        for line in lines:
            print(line)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            for line in lines:
                out.write(line + "\n")
    else:
        if not docs_only(base, head):
            raise ValueError("Light check contains a non-allowlisted change or empty diff")
        subprocess.run(["git", "diff", "--check", base, head], check=True, env=git_environment())
        print("Documentation allowlist and diff whitespace checks passed")


if __name__ == "__main__":
    main()
