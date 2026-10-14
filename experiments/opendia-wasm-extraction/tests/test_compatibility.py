"""Source-version compatibility gates: no silent fallback scientific implementation."""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = Path(__file__).with_name('iterator_DIAHelper_fixture.cpp')

class CompatibilityTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which('g++'), 'g++ not installed')
    def test_alternate_iterator_body_compiles_and_passes_native_regression(self):
        with tempfile.TemporaryDirectory() as directory:
            # Build script intentionally owns its temporary build directory under
            # ROOT; don't mutate a real checkout while testing the fixture.
            from sys import path as syspath
            syspath.insert(0, str(ROOT))
            from generate_source import extract, function_body
            source = FIXTURE.read_text()
            self.assertNotIn('weighted_im_sum', source)
            output = Path(directory)
            extract(FIXTURE, output / 'generated')
            emitted = (output / 'generated/extraction_functions.inc').read_text()
            self.assertIn(function_body(source, 'integrateWindow_'), emitted)
            proc = subprocess.run(['g++', '-std=c++17', '-O2', '-I', directory,
                                   str(ROOT/'kernel.cpp'), str(ROOT/'native_test.cpp'),
                                   '-o', str(output/'native_test')], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            result = subprocess.run([str(output/'native_test')], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('native_scientific_kernel=PASS', result.stdout)

    def test_missing_emscripten_fails_explicitly(self):
        # Needn't execute the user's whole build; check the script does not
        # silently accept a missing compiler in its default WASM mode.
        script = (ROOT/'build_spike.sh').read_text()
        self.assertIn('MODE=wasm', script)
        self.assertIn('command -v em++', script)
        self.assertIn('return 2', script)
        self.assertIn('MODE=native', script)

if __name__ == '__main__':
    unittest.main()
