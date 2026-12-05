"""Tests for patch-anchored.py (proposal 610b9a9f, adoption condition (d)).

Run: python3 -m unittest discover -s .claude/skills/implement/references -p "test_*.py"
"""
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "patch-anchored.py")


class PatchAnchoredTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def write_bytes(self, name, data):
        path = os.path.join(self.dir, name)
        with open(path, "wb") as fh:
            fh.write(data)
        return path

    def read_bytes(self, path):
        with open(path, "rb") as fh:
            return fh.read()

    def run_spec(self, edits, dry=False):
        spec = self.write_bytes("spec.json", json.dumps(edits).encode("utf-8"))
        env = dict(os.environ)
        env.pop("DRY", None)
        if dry:
            env["DRY"] = "1"
        return subprocess.run(
            [sys.executable, HELPER, spec], env=env, capture_output=True, text=True
        )

    def test_crlf_file_patched_with_lf_spec_text_keeps_crlf(self):
        path = self.write_bytes("a.kt", b"fun f() {\r\n    a()\r\n    b()\r\n}\r\n")
        result = self.run_spec([{"file": path, "old": "    a()\n    b()\n", "new": "    c()\n"}])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.read_bytes(path), b"fun f() {\r\n    c()\r\n}\r\n")

    def test_lf_file_is_patched_and_stays_lf(self):
        path = self.write_bytes("a.mjs", b"const x = 1\nconst y = 2\n")
        result = self.run_spec([{"file": path, "old": "const y = 2", "new": "const y = 3"}])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.read_bytes(path), b"const x = 1\nconst y = 3\n")

    def test_backslashes_survive_byte_for_byte(self):
        original = b"s.replace(/\\r\\n/g, '\\n')\n"
        path = self.write_bytes("b.mjs", original)
        result = self.run_spec([{"file": path, "old": "/\\r\\n/g", "new": "/\\r?\\n/g"}])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.read_bytes(path), b"s.replace(/\\r?\\n/g, '\\n')\n")

    def test_multi_file_spec_with_one_bad_anchor_writes_nothing(self):
        good = self.write_bytes("good.kt", b"val a = 1\r\n")
        bad = self.write_bytes("bad.kt", b"val b = 2\r\n")
        result = self.run_spec([
            {"file": good, "old": "val a = 1", "new": "val a = 9"},
            {"file": bad, "old": "val missing = 0", "new": "val b = 9"},
        ])
        self.assertEqual(result.returncode, 1)
        self.assertIn("anchor found 0 times", result.stderr)
        self.assertIn("no file written", result.stderr)
        self.assertEqual(self.read_bytes(good), b"val a = 1\r\n")
        self.assertEqual(self.read_bytes(bad), b"val b = 2\r\n")
        self.assertEqual(sorted(os.listdir(self.dir)), ["bad.kt", "good.kt", "spec.json"])

    def test_duplicate_anchor_fails_with_its_count(self):
        path = self.write_bytes("dup.kt", b"x()\nx()\n")
        result = self.run_spec([{"file": path, "old": "x()", "new": "y()"}])
        self.assertEqual(result.returncode, 1)
        self.assertIn("anchor found 2 times", result.stderr)
        self.assertEqual(self.read_bytes(path), b"x()\nx()\n")

    def test_dry_run_validates_but_writes_nothing(self):
        path = self.write_bytes("d.kt", b"val a = 1\n")
        result = self.run_spec([{"file": path, "old": "val a = 1", "new": "val a = 2"}], dry=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DRY=1", result.stdout)
        self.assertEqual(self.read_bytes(path), b"val a = 1\n")

    def test_crlf_spec_text_against_lf_file_fails_closed(self):
        path = self.write_bytes("e.mjs", b"a\nb\n")
        result = self.run_spec([{"file": path, "old": "a\r\nb", "new": "c"}])
        self.assertEqual(result.returncode, 1)
        self.assertIn("anchor found 0 times", result.stderr)
        self.assertEqual(self.read_bytes(path), b"a\nb\n")

    def load_helper(self):
        spec = importlib.util.spec_from_file_location("patch_anchored_under_test", HELPER)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def run_in_process(self, edits, replace_side_effect=None):
        spec = self.write_bytes("spec.json", json.dumps(edits).encode("utf-8"))
        module = self.load_helper()
        out, err = io.StringIO(), io.StringIO()
        real_replace = os.replace
        calls = []

        def replace(src, dst):
            calls.append((src, dst))
            if replace_side_effect is not None:
                replace_side_effect(len(calls))
            real_replace(src, dst)

        with mock.patch.dict(os.environ, {"DRY": ""}), mock.patch.object(module.os, "replace", replace), \
                redirect_stdout(out), redirect_stderr(err):
            code = module.main(["patch-anchored.py", spec])
        return code, out.getvalue(), err.getvalue()

    def test_replace_failure_names_written_files_and_leaves_no_temp(self):
        first = self.write_bytes("first.kt", b"val a = 1\n")
        second = self.write_bytes("second.kt", b"val b = 2\n")

        def fail_second(n):
            if n == 2:
                raise PermissionError("denied")

        code, out, err = self.run_in_process([
            {"file": first, "old": "val a = 1", "new": "val a = 9"},
            {"file": second, "old": "val b = 2", "new": "val b = 9"},
        ], fail_second)
        self.assertEqual(code, 1)
        self.assertIn("FAIL", err)
        self.assertIn(first, err)
        self.assertIn(second, err)
        self.assertEqual(self.read_bytes(first), b"val a = 9\n")
        self.assertEqual(self.read_bytes(second), b"val b = 2\n")
        self.assertEqual(sorted(os.listdir(self.dir)), ["first.kt", "second.kt", "spec.json"])

    def test_copymode_runs_from_original_to_temp(self):
        path = self.write_bytes("m.kt", b"val a = 1\n")
        module = self.load_helper()
        spec = self.write_bytes("spec.json", json.dumps([{"file": path, "old": "val a = 1", "new": "val a = 2"}]).encode())
        with mock.patch.object(module.shutil, "copymode", wraps=shutil.copymode) as cm, \
                redirect_stdout(io.StringIO()):
            self.assertEqual(module.main(["patch-anchored.py", spec]), 0)
        self.assertEqual(len(cm.call_args_list), 1)
        src, dst = cm.call_args_list[0].args
        self.assertEqual(os.path.normcase(src), os.path.normcase(os.path.realpath(path)))
        self.assertTrue(dst.endswith(".patch-anchored.tmp"))

    @unittest.skipIf(os.name == "nt", "POSIX permission modes only")
    def test_patched_file_keeps_executable_mode(self):
        path = self.write_bytes("run.sh", b"echo a\n")
        os.chmod(path, 0o755)
        result = self.run_spec([{"file": path, "old": "echo a", "new": "echo b"}])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o755)

    def test_overlapping_anchor_is_rejected_with_its_count(self):
        path = self.write_bytes("o.kt", b"aaa\n")
        result = self.run_spec([{"file": path, "old": "aa", "new": "b"}])
        self.assertEqual(result.returncode, 1)
        self.assertIn("anchor found 2 times", result.stderr)
        self.assertEqual(self.read_bytes(path), b"aaa\n")

    def test_non_overlapping_repeats_still_count_all(self):
        path = self.write_bytes("n.kt", b"aa-aa\n")
        result = self.run_spec([{"file": path, "old": "aa", "new": "b"}])
        self.assertEqual(result.returncode, 1)
        self.assertIn("anchor found 2 times", result.stderr)


if __name__ == "__main__":
    unittest.main()
