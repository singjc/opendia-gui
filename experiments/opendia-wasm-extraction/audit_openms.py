#!/usr/bin/env python3
"""Read-only, source-grounded OpenDIA dependency starting point."""
import argparse
from pathlib import Path
import json
import re

p = argparse.ArgumentParser()
p.add_argument('--openms', type=Path, required=True)
p.add_argument('--out', type=Path, default=Path('experiments/opendia-wasm-extraction/build/source_audit.json'))
a=p.parse_args()
root=a.openms.resolve()
if not (root/'CMakeLists.txt').is_file():
    p.error(f'OpenMS root missing CMakeLists.txt: {root}')
# Avoid guessing an OpenDIA path; enumerate concrete matches within real source.
entries = sorted((root/'src').rglob('*OpenDIA*.cpp')) if (root/'src').is_dir() else []
dia = sorted((root/'src').rglob('DIAHelper.cpp')) if (root/'src').is_dir() else []
includes={}
for file in [*entries, *dia]:
    text=file.read_text(errors='replace')
    includes[str(file.relative_to(root))]=sorted(set(re.findall(r'^\s*#include\s*[<"]([^>"]+)',text,re.M)))
report={'openms_root':str(root),'opendia_candidates':[str(f.relative_to(root)) for f in entries],
        'diahelper_candidates':[str(f.relative_to(root)) for f in dia],
        'direct_includes':includes,
        'cmake_dependency_declarations':[]}
for cmake in [root/'CMakeLists.txt', *sorted((root/'cmake').rglob('*.cmake'))] if (root/'cmake').exists() else [root/'CMakeLists.txt']:
    for i,line in enumerate(cmake.read_text(errors='replace').splitlines(),1):
        if re.search(r'\b(find_package|FetchContent_Declare)\s*\(',line,re.I):
            report['cmake_dependency_declarations'].append(f'{cmake.relative_to(root)}:{i}:{line.strip()}')
a.out.parent.mkdir(parents=True,exist_ok=True)
a.out.write_text(json.dumps(report,indent=2)+'\n')
print('audit_written='+str(a.out))
print('opendia_sources='+str(len(entries))+' diahelper_sources='+str(len(dia)))
