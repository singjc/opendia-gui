"""The source audit does not guess an absent OpenMS translation unit."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT=Path(__file__).resolve().parents[1]/'audit_openms.py'

class AuditTest(unittest.TestCase):
    def test_source_audit_finds_concrete_paths(self):
        with tempfile.TemporaryDirectory() as td:
            base=Path(td)
            (base/'CMakeLists.txt').write_text('find_package(XercesC REQUIRED)\n')
            (base/'src').mkdir()
            d=base/'src'/'topp'; d.mkdir()
            (d/'OpenDIA.cpp').write_text('#include <OpenMS/DATASTRUCTURES/String.h>\n')
            out=base/'audit.json'
            subprocess.run([sys.executable,str(SCRIPT),'--openms',str(base),'--out',str(out)],check=True,capture_output=True)
            report=json.loads(out.read_text())
            self.assertEqual(report['opendia_candidates'],['src/topp/OpenDIA.cpp'])
            self.assertIn('OpenMS/DATASTRUCTURES/String.h',report['direct_includes']['src/topp/OpenDIA.cpp'])
            self.assertTrue(any('XercesC' in line for line in report['cmake_dependency_declarations']))

if __name__ == '__main__': unittest.main()
