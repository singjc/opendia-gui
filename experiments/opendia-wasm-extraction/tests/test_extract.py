"""Minimal source-fidelity and extraction regression checks."""
import tempfile
import os
import unittest
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from generate_source import function_body, extract

class ExtractTest(unittest.TestCase):
    def test_scientific_function_kept_verbatim(self):
        source_file = Path(os.environ.get('DIAHELPER_SOURCE',
          str(Path.home() / 'Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp')))
        if not source_file.exists():
            self.skipTest('run build_spike.sh with the current OpenMS source first')
        source = source_file.read_text()
        with tempfile.TemporaryDirectory() as tmp:
            extract(source_file, Path(tmp))
            output = (Path(tmp)/'extraction_functions.inc').read_text()
            for name in ('adjustExtractionWindow', 'integrateWindow_'):
                self.assertIn(function_body(source, name), output)
    def test_comment_braces_and_quoted_braces(self):
        s='void integrateWindow_() { /* }} */ const char *s="}"; if (true) { return; } }\n'
        self.assertEqual(function_body(s,'integrateWindow_'),s.strip()+'\n')
    def test_missing_function_fails(self):
        with self.assertRaises(ValueError): function_body('void other() {}','integrateWindow_')
    def test_duplicates_fail(self):
        with self.assertRaises(ValueError): function_body('void integrateWindow_(){} void integrateWindow_(){}','integrateWindow_')

if __name__=='__main__': unittest.main()
