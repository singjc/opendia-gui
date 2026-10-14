#!/usr/bin/env python3
"""Extract unchanged scientific functions from the checkout's DIAHelper.cpp.

This is a narrow cross-compilation pilot, NOT an OpenMS library substitute.
"""
import argparse
import hashlib
import json
from pathlib import Path

FUNCTIONS = ("adjustExtractionWindow", "integrateWindow_")


def function_body(source: str, name: str) -> str:
    import re
    matches = list(re.finditer(r"\bvoid\s+" + re.escape(name) + r"\s*\(", source))
    if len(matches) != 1:
        raise ValueError(f"Expected one definition of {name}, found {len(matches)}")
    start = matches[0].start()
    opening = source.find("{", matches[0].end())
    if opening < 0 or ";" in source[matches[0].end():opening]:
        raise ValueError(f"Missing definition body: {name}")
    # Count lexical braces, not braces within comments or literals.
    depth = 0
    mode = "code"
    i = opening
    while i < len(source):
        c, n = source[i], source[i+1] if i + 1 < len(source) else ""
        if mode == "line":
            if c == "\n": mode = "code"
        elif mode == "block":
            if c == "*" and n == "/": mode, i = "code", i + 1
        elif mode in ('"', "'"):
            if c == "\\": i += 1
            elif c == mode: mode = "code"
        elif c == "/" and n == "/": mode, i = "line", i + 1
        elif c == "/" and n == "*": mode, i = "block", i + 1
        elif c in ('"', "'"): mode = c
        elif c == "{": depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return source[start:i+1] + "\n"
        i += 1
    raise ValueError(f"Unterminated definition: {name}")


def extract(source_path: Path, destination: Path):
    source_path = source_path.resolve(strict=True)
    data = source_path.read_bytes()
    source = data.decode("utf-8")
    funcs = [function_body(source, name) for name in FUNCTIONS]
    # Do not fingerprint local variable names or search-loop implementations.
    # OpenMS revisions use either pointer loops (weighted_im_sum) or iterator
    # loops (im += ...). Preserve the exact function bodies, then require a
    # successful native scientific regression before emitting usable WASM.
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / "extraction_functions.inc"
    # The source is generated only from the supplied code; no scientific body is rewritten.
    target.write_text("// Generated verbatim from " + str(source_path) + "\n"
                      + "// Original code copyright OpenMS authors; SPDX-License-Identifier: BSD-3-Clause\n"
                      + "namespace OpenMS::DIAHelpers {\n\n"
                      + "\n".join(funcs) + "}\n")
    manifest = {
        "source_file": str(source_path),
        "source_sha256": hashlib.sha256(data).hexdigest(),
        "generated_sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
        "functions": list(FUNCTIONS),
        "compatibility_gate": "Native C++ compile and numerical regression; WASM/native parity required separately",
        "limitations": "extracted OpenMS functions compiled against thin pilot data-access shims; not full OpenDIA/OpenMS",
    }
    (destination / "provenance.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print("extraction_generated=PASS", target)
    print("source_sha256=" + manifest["source_sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="Existing OpenMS DIAHelper.cpp")
    parser.add_argument("--out", default=Path("experiments/opendia-wasm-extraction/build/generated"), type=Path)
    a = parser.parse_args()
    extract(a.source, a.out)
