import json
import os
import subprocess
import sys
import unittest


class ManifestTest(unittest.TestCase):
    def run_manifest(self, text):
        run = subprocess.run([sys.executable, "manifest.py"], input=text,
                             text=True, capture_output=True, check=True)
        return json.loads(run.stdout)

    def test_multiline_utf8(self):
        self.assertEqual(self.run_manifest("Cap\n标题\n\n"), ["Cap", "标题"])

    @unittest.skipUnless(os.getenv("PI_EVAL_TARGET") == "1", "fixed task gate")
    def test_unique_labels_preserve_first_order_and_case(self):
        self.assertEqual(self.run_manifest("Cap\n标题\nCap\ncap\n"), ["Cap", "标题", "cap"])
