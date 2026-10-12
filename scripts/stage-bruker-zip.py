#!/usr/bin/env python3
"""Extract a user-selected Bruker .d.zip into one private .d directory.

The caller owns the upload quota and creates a fresh parent folder. No archive
member may escape the destination or create symlinks/special files.
"""
import shutil
import stat
import sys
import zipfile
from pathlib import Path

MAX_ENTRIES = 10_000
MAX_FILE = 32 * 1024**3
MAX_TOTAL = 96 * 1024**3


def extract(archive_path: Path, destination: Path) -> None:
    with zipfile.ZipFile(archive_path) as archive:
        entries = archive.infolist()
        if not entries or len(entries) > MAX_ENTRIES:
            raise ValueError('ZIP must contain 1–10,000 entries')
        paths = []
        total = 0
        for entry in entries:
            raw = entry.filename.rstrip('/') if entry.is_dir() else entry.filename
            parts = raw.split('/')
            if (not raw or raw.startswith('/') or '\\' in raw or
                any(not component or component in ('.', '..') or len(component) > 200 or
                    any(ord(c) < 32 or c in '<>:"|?*' for c in component) for component in parts)):
                raise ValueError('ZIP contains an unsafe member path')
            mode = (entry.external_attr >> 16) & 0o170000
            if mode not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise ValueError('ZIP links and special files are not allowed')
            if entry.flag_bits & 1:
                raise ValueError('Encrypted ZIP entries are not supported')
            if entry.file_size > MAX_FILE:
                raise ValueError('ZIP member exceeds 32 GiB limit')
            total += entry.file_size
            if total > MAX_TOTAL:
                raise ValueError('ZIP exceeds 96 GiB uncompressed limit')
            paths.append(parts)

        files = [parts for entry, parts in zip(entries, paths) if not entry.is_dir()]
        if not files:
            raise ValueError('ZIP has no files')
        # Match the desktop runner's wrapped-vs-unwrapped .d behavior.
        wrapped = all(len(parts) > 1 and parts[0].lower().endswith('.d') and
                      parts[0] == files[0][0] for parts in files)
        if not wrapped and any(parts[0].lower().endswith('.d') for parts in files):
            raise ValueError('ZIP has inconsistent Bruker .d root directories')

        seen = set()
        for entry, parts in zip(entries, paths):
            relative_parts = parts[1:] if wrapped else parts
            if not relative_parts:
                if entry.is_dir():
                    continue  # The wrapper directory itself.
                raise ValueError('ZIP has a file in place of its .d directory')
            key = '/'.join(relative_parts).casefold()
            if key in seen:
                raise ValueError('ZIP contains duplicate member paths')
            seen.add(key)

        # Extraction is staged in a fresh, private directory supplied by worker.
        destination.mkdir(mode=0o700)
        for entry, parts in zip(entries, paths):
            relative_parts = parts[1:] if wrapped else parts
            if not relative_parts:
                continue
            target = destination.joinpath(*relative_parts)
            if entry.is_dir():
                target.mkdir(mode=0o700, parents=True, exist_ok=True)
                continue
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            size = 0
            with archive.open(entry) as source, target.open('xb') as output:
                target.chmod(0o600)
                while chunk := source.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_FILE or size > entry.file_size:
                        raise ValueError('ZIP entry exceeded its declared size')
                    output.write(chunk)
            if size != entry.file_size:
                raise ValueError('ZIP entry size mismatch')


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3:
            raise ValueError('Expected archive and destination paths')
        extract(Path(sys.argv[1]), Path(sys.argv[2]))
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError, NotImplementedError) as exc:
        print(f'{type(exc).__name__}: {exc}', file=sys.stderr)
        sys.exit(2)
