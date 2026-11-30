"""Stdlib-only structural, security, CLI-drift, and offline smoke tests for nightly-qa.yml."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[2]
NIGHTLY_WORKFLOW = REPO / ".github/workflows/nightly-qa.yml"
CI_WORKFLOW = REPO / ".github/workflows/ci.yml"
CASES_FILE = REPO / "scripts/qa/deepseek-eval-cases.json"
NODE = shutil.which("node")

RUN_KEY_RE = re.compile(r"^(?P<prefix>[ ]*(?:-\s+)?)run:[ \t]*(?P<rest>.*)$")
BLOCK_SCALAR_RE = re.compile(r"^[|>][+-]?[0-9]*[ \t]*(?:#.*)?$")
ACTION_USES_RE = re.compile(r"^\s*(?:-\s+)?uses:\s*([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)@([^\s#]+)", re.MULTILINE)
NODE_QA_CALL_RE = re.compile(r"\bnode\s+(scripts/qa/[\w./-]+\.mjs)\b([^\n;|&]*)")
CLI_FLAG_RE = re.compile(r"(?<!\S)--([a-zA-Z0-9][a-zA-Z0-9-]*)(?:=|\s|$)")
PARSE_ARGS_OPTIONS_RE = re.compile(
    r"parseArgs\s*\(\s*\{[\s\S]*?\boptions\s*:\s*\{(?P<options>[\s\S]*?)\}\s*,?\s*\}\s*\)"
)
OPTION_KEY_RE = re.compile(r"""(?:["']([a-zA-Z0-9-]+)["']|\b([a-zA-Z0-9_]+))\s*:\s*\{""")


def extract_run_blocks(yaml_text: str) -> list[str]:
    """Extract all single-line, multi-line plain/quoted, and block-scalar `run:` scripts."""
    lines = yaml_text.replace("\r\n", "\n").split("\n")
    blocks: list[str] = []
    index = 0
    total = len(lines)

    while index < total:
        line = lines[index]
        match = RUN_KEY_RE.match(line)
        if not match:
            index += 1
            continue

        key_indent = len(match.group("prefix"))
        rest = match.group("rest").strip()
        index += 1

        if BLOCK_SCALAR_RE.match(rest):
            collected: list[str] = []
            content_indent: int | None = None
            while index < total:
                candidate = lines[index]
                stripped = candidate.lstrip(" ")
                if stripped == "" or stripped.startswith("\t"):
                    if candidate.strip() == "":
                        collected.append("")
                        index += 1
                        continue
                leading_spaces = len(candidate) - len(stripped)
                if leading_spaces <= key_indent:
                    break
                if content_indent is None:
                    content_indent = leading_spaces
                collected.append(candidate[min(content_indent, leading_spaces):])
                index += 1
            blocks.append("\n".join(collected).rstrip("\n"))
        else:
            collected = [rest] if rest else []
            while index < total:
                candidate = lines[index]
                if candidate.strip() == "":
                    break
                stripped = candidate.lstrip(" ")
                leading_spaces = len(candidate) - len(stripped)
                if leading_spaces <= key_indent:
                    break
                collected.append(stripped)
                index += 1
            blocks.append("\n".join(collected))

    return blocks


def extract_qa_cli_invocations(run_block: str) -> list[tuple[str, list[str]]]:
    """Return `(script_rel_path, [long_flag_names])` for every `node scripts/qa/...` call."""
    normalized = re.sub(r"\\\n[ \t]*", " ", run_block.replace("\r\n", "\n"))
    invocations: list[tuple[str, list[str]]] = []
    for match in NODE_QA_CALL_RE.finditer(normalized):
        script_rel = match.group(1)
        args_tail = match.group(2)
        flags = CLI_FLAG_RE.findall(args_tail)
        invocations.append((script_rel, flags))
    return invocations


def extract_supported_cli_flags(mjs_text: str) -> set[str]:
    """Parse option names declared in `parseArgs({ options: { ... } })`."""
    match = PARSE_ARGS_OPTIONS_RE.search(mjs_text)
    if not match:
        raise AssertionError("Could not locate parseArgs options block in script")
    options_body = match.group("options")
    supported: set[str] = set()
    for key_match in OPTION_KEY_RE.finditer(options_body):
        key = key_match.group(1) or key_match.group(2)
        if key not in {"type", "default", "short", "multiple"}:
            supported.add(key)
    return supported


def find_working_posix_bash() -> str | None:
    """Locate a bash binary that can see the repository checkout and invoke Node."""
    candidates: list[str] = []
    if os.name == "nt":
        for git_bash in (
            r"C:\Program Files\Git\bin\bash.exe",
            r"C:\Program Files\Git\usr\bin\bash.exe",
        ):
            if Path(git_bash).is_file():
                candidates.append(git_bash)
    which_bash = shutil.which("bash")
    if which_bash and which_bash not in candidates:
        if not (os.name == "nt" and "system32" in which_bash.lower()):
            candidates.append(which_bash)

    for bash_bin in candidates:
        try:
            probe = subprocess.run(
                [bash_bin, "-c", "test -f scripts/qa/deepseek-eval.mjs && node -e 'process.exit(0)'"],
                cwd=REPO,
                capture_output=True,
                text=True,
                timeout=10,
            )
            if probe.returncode == 0:
                return bash_bin
        except OSError:
            continue
    return None


class NightlyWorkflowContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not NIGHTLY_WORKFLOW.is_file():
            raise AssertionError(f"Missing workflow file: {NIGHTLY_WORKFLOW}")
        cls.workflow_text = NIGHTLY_WORKFLOW.read_text(encoding="utf-8").replace("\r\n", "\n")
        cls.ci_text = CI_WORKFLOW.read_text(encoding="utf-8").replace("\r\n", "\n")

    def test_extract_run_blocks_catches_all_yaml_scalar_forms(self):
        sample = "\n".join([
            "jobs:",
            "  demo:",
            "    steps:",
            "      - run: echo ${{ inputs.inline }}",
            '      - run: "echo ${{ secrets.QUOTED }}"',
            "      - name: Continuation",
            "        run: echo first",
            "          ${{ vars.SECOND }}",
            "      - name: Literal",
            "        run: |",
            "          set -euo pipefail",
            "          echo ${{ github.ref }}",
            "      - name: Folded",
            "        run: >-",
            "          echo folded ${{ inputs.folded }}",
        ])
        blocks = extract_run_blocks(sample)
        self.assertEqual(len(blocks), 5)
        for block in blocks:
            self.assertIn("${{", block)

    def test_required_triggers_permissions_safety_and_action_versions(self):
        text = self.workflow_text
        self.assertRegex(text, r"(?m)^permissions:\n[ ]{2}contents:\s*read\s*$")
        self.assertNotRegex(text, r"(?m)^\s*[a-z-]+:\s*write\b", "Nightly QA workflow must remain read-only")

        self.assertRegex(text, r"(?m)^on:\n[\s\S]*?^[ ]{2}schedule:\n[ ]{4}-\s*cron:\s*\"17 19 \* \* \*\"")
        self.assertRegex(text, r"(?m)^[ ]{2}workflow_dispatch:\n[ ]{4}inputs:")
        for expected_option in ('"auto"', '"offline"', '"live"'):
            self.assertIn(expected_option, text)
        self.assertRegex(text, r"(?m)^[ ]{6}triage_sample:\n[\s\S]*?type:\s*boolean")

        self.assertRegex(text, r"(?m)^concurrency:\n[ ]{2}group:\s*nightly-deepseek-qa-\$\{\{\s*github\.ref\s*\}\}\n[ ]{2}cancel-in-progress:\s*true\s*$")
        self.assertRegex(text, r"(?m)^[ ]{4}runs-on:\s*ubuntu-24\.04\s*$")
        self.assertRegex(text, r"(?m)^[ ]{4}timeout-minutes:\s*20\s*$")
        self.assertRegex(text, r"(?m)uses:\s*actions/checkout@v4\n[ ]+with:\n[ ]+persist-credentials:\s*false\b")
        self.assertRegex(text, r"(?m)uses:\s*actions/setup-node@v4\n[ ]+with:\n[ ]+node-version:\s*\"22\"")
        self.assertRegex(
            text,
            r"(?m)- name:\s*Upload sanitized QA reports\n"
            r"[ ]+if:\s*always\(\)\n"
            r"[ ]+uses:\s*actions/upload-artifact@v4\n"
            r"[ ]+with:\n"
            r"[\s\S]*?path:\s*qa-artifacts/deepseek-nightly/\n"
            r"[\s\S]*?retention-days:\s*14\b",
        )

        ci_versions = dict(ACTION_USES_RE.findall(self.ci_text))
        nightly_versions = dict(ACTION_USES_RE.findall(text))
        for action in ("actions/checkout", "actions/setup-node", "actions/upload-artifact"):
            self.assertIn(action, nightly_versions)
            self.assertEqual(
                nightly_versions[action],
                ci_versions[action],
                f"{action} version in nightly-qa.yml must match ci.yml",
            )

    def test_zero_template_expression_injection_and_scoped_secrets(self):
        blocks = extract_run_blocks(self.workflow_text)
        self.assertGreaterEqual(len(blocks), 1, "Expected at least one run: block in nightly-qa.yml")
        for block in blocks:
            self.assertNotIn("${{", block, "GitHub template expressions are forbidden inside run: scripts")
            self.assertNotIn("}}", block, "Closing template tokens are forbidden inside run: scripts")
            self.assertNotRegex(block, r"(?m)^\s*set\s+-[A-Za-z]*x", "Shell xtrace must never be enabled around secrets")

        secret_refs = re.findall(r"\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}", self.workflow_text)
        self.assertEqual(len(secret_refs), 1, "DEEPSEEK_API_KEY should be bound once at step env scope")
        self.assertRegex(
            self.workflow_text,
            r"(?m)^[ ]{8}env:\n(?:[ ]{10}.*\n)*?[ ]{10}DEEPSEEK_API_KEY:\s*\$\{\{\s*secrets\.DEEPSEEK_API_KEY\s*\}\}\s*$",
        )

    def test_qa_cli_scripts_exist_and_all_flags_match_source_contracts(self):
        blocks = extract_run_blocks(self.workflow_text)
        invocations = [item for block in blocks for item in extract_qa_cli_invocations(block)]
        self.assertGreaterEqual(len(invocations), 2, "Workflow must invoke both eval and triage scripts")

        seen_scripts = {script_rel for script_rel, _ in invocations}
        self.assertEqual(
            seen_scripts,
            {"scripts/qa/deepseek-eval.mjs", "scripts/qa/deepseek-feedback-triage.mjs"},
        )

        for script_rel, flags in invocations:
            script_path = REPO / script_rel
            self.assertTrue(script_path.is_file(), f"Missing QA script referenced by workflow: {script_rel}")
            self.assertGreater(len(flags), 0, f"Expected explicit CLI flags for {script_rel}")
            supported = extract_supported_cli_flags(script_path.read_text(encoding="utf-8"))
            for flag in flags:
                self.assertIn(
                    flag,
                    supported,
                    f"CLI flag --{flag} in nightly-qa.yml is not supported by {script_rel} ({sorted(supported)})",
                )

    def test_eval_cases_json_and_offline_end_to_end_smoke(self):
        self.assertIsNotNone(NODE, "Node.js is required to execute QA CLI offline smoke tests")
        self.assertTrue(CASES_FILE.is_file(), f"Missing default cases fixture: {CASES_FILE}")
        cases = json.loads(CASES_FILE.read_text(encoding="utf-8"))
        self.assertIsInstance(cases, list)
        self.assertGreaterEqual(len(cases), 5)
        for entry in cases:
            self.assertIsInstance(entry, dict)
            for key in ("id", "dimension", "rubric", "reference", "transcript", "offlineScore"):
                self.assertIn(key, entry)

        clean_env = {k: v for k, v in os.environ.items() if not k.startswith("DEEPSEEK_")}
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            report_path = out_dir / "qa-report.json"
            defect_path = out_dir / "qa-defect.json"
            issue_path = out_dir / "qa-issue.md"

            eval_res = subprocess.run(
                [
                    NODE,
                    str(REPO / "scripts/qa/deepseek-eval.mjs"),
                    "--dry-run",
                    "--min-pass-rate",
                    "0.8",
                    "--output",
                    str(report_path),
                ],
                cwd=REPO,
                env=clean_env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(eval_res.returncode, 0, eval_res.stderr)
            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertTrue(report["dryRun"])
            self.assertTrue(report["passed"])
            self.assertEqual(report["totalCases"], len(cases))

            triage_res = subprocess.run(
                [
                    NODE,
                    str(REPO / "scripts/qa/deepseek-feedback-triage.mjs"),
                    "--dry-run",
                    "--input",
                    str(report_path),
                    "--json-out",
                    str(defect_path),
                    "--markdown-out",
                    str(issue_path),
                ],
                cwd=REPO,
                env=clean_env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(triage_res.returncode, 0, triage_res.stderr)
            defect = json.loads(defect_path.read_text(encoding="utf-8"))
            self.assertIn(defect["severity"], ("P0", "P1", "P2"))
            self.assertIn("<!-- deepseek-qa:", issue_path.read_text(encoding="utf-8"))

    def test_workflow_shell_modes_fallback_and_secret_guard(self):
        bash_bin = find_working_posix_bash()
        if os.name == "posix":
            self.assertIsNotNone(bash_bin, "POSIX CI environments must execute workflow bash smoke tests")
        elif bash_bin is None:
            self.skipTest("No POSIX bash mapped to workspace on this Windows host")

        blocks = extract_run_blocks(self.workflow_text)
        self.assertEqual(len(blocks), 1)
        script = blocks[0]

        base_env = {k: v for k, v in os.environ.items() if not k.startswith("DEEPSEEK_")}

        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)

            # 1. Default auto mode without DEEPSEEK_API_KEY falls back to deterministic offline mode.
            auto_dir = (tmp_root / "auto-reports").as_posix()
            auto_summary = tmp_root / "auto-summary.md"
            auto_res = subprocess.run(
                [bash_bin, "-c", script],
                cwd=REPO,
                env={
                    **base_env,
                    "QA_INPUT_MODE": "auto",
                    "QA_TRIAGE_SAMPLE": "",
                    "QA_REPORT_DIR": auto_dir,
                    "GITHUB_STEP_SUMMARY": auto_summary.as_posix(),
                },
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(auto_res.returncode, 0, auto_res.stderr)
            summary_md = auto_summary.read_text(encoding="utf-8")
            self.assertIn("`offline-fallback`", summary_md)
            self.assertTrue((tmp_root / "auto-reports/qa-report.json").is_file())
            self.assertTrue((tmp_root / "auto-reports/qa-defect.json").is_file())
            self.assertTrue((tmp_root / "auto-reports/qa-issue.md").is_file())

            # 2. Explicit offline mode with triage_sample=false skips triage and never leaks a present secret.
            sentinel_secret = "sk-unit-sentinel-never-echo-987654"
            offline_dir = (tmp_root / "offline-reports").as_posix()
            offline_summary = tmp_root / "offline-summary.md"
            offline_res = subprocess.run(
                [bash_bin, "-c", script],
                cwd=REPO,
                env={
                    **base_env,
                    "QA_INPUT_MODE": "offline",
                    "QA_TRIAGE_SAMPLE": "false",
                    "DEEPSEEK_API_KEY": sentinel_secret,
                    "QA_REPORT_DIR": offline_dir,
                    "GITHUB_STEP_SUMMARY": offline_summary.as_posix(),
                },
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(offline_res.returncode, 0, offline_res.stderr)
            offline_md = offline_summary.read_text(encoding="utf-8")
            self.assertIn("`offline`", offline_md)
            self.assertIn("skipped (triage_sample=false)", offline_md)
            self.assertTrue((tmp_root / "offline-reports/qa-report.json").is_file())
            self.assertFalse((tmp_root / "offline-reports/qa-defect.json").exists())
            for text_blob in (offline_res.stdout, offline_res.stderr, offline_md):
                self.assertNotIn(sentinel_secret, text_blob)

            # 3. Explicit live mode without DEEPSEEK_API_KEY fails fast with actionable message.
            live_summary = tmp_root / "live-summary.md"
            live_res = subprocess.run(
                [bash_bin, "-c", script],
                cwd=REPO,
                env={
                    **base_env,
                    "QA_INPUT_MODE": "live",
                    "DEEPSEEK_API_KEY": "   ",
                    "QA_REPORT_DIR": (tmp_root / "live-reports").as_posix(),
                    "GITHUB_STEP_SUMMARY": live_summary.as_posix(),
                },
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(live_res.returncode, 0)
            self.assertIn("MISSING_API_KEY", live_res.stderr)

            # 4. Untrusted mode value is rejected by strict whitelist.
            bad_res = subprocess.run(
                [bash_bin, "-c", script],
                cwd=REPO,
                env={**base_env, "QA_INPUT_MODE": "auto; echo injected"},
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(bad_res.returncode, 0)
            self.assertNotIn("injected", bad_res.stdout)


if __name__ == "__main__":
    unittest.main()
