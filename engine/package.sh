#!/usr/bin/env bash
# Package a built OpenDIA into a portable folder and archive that runs without an
# OpenMS installation: bin/OpenDIA, its libraries, share/OpenMS (incl. PeptDeep models
# and the Thermo .NET assemblies), a private .NET runtime, launchers and PATH installers.
#
#   engine/package.sh --build <OpenMS build dir> --source <OpenMS source dir> \
#     --platform linux-x64|linux-arm64|macos-arm64|windows-x64 --version 0.1.0 --out dist-engine \
#     [--dotnet <.NET runtime dir>] [--search <extra library dir>]... [--no-archive]
#
# Linux needs patchelf, macOS needs dylibbundler. Works with bash 3.2 (macOS) and Git Bash.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
build="" source="" platform="" version="" out="" dotnet="" archive=1
search=()
while (($#)); do
  case "$1" in
    --build) build=$2; shift 2 ;;
    --source) source=$2; shift 2 ;;
    --platform) platform=$2; shift 2 ;;
    --version) version=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --dotnet) dotnet=$2; shift 2 ;;
    --search) search+=("$2"); shift 2 ;;
    --no-archive) archive=0; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[[ -d "$build" && -d "$source/share/OpenMS" && -n "$platform" && -n "$version" && -n "$out" ]] || {
  sed -n '2,10p' "${BASH_SOURCE[0]}" >&2; exit 2; }
case "$platform" in linux-*|macos-*|windows-*) ;; *) echo "Unknown platform $platform" >&2; exit 2 ;; esac
build=$(cd "$build" && pwd); source=$(cd "$source" && pwd)
name="opendia-engine-$version-$platform"
mkdir -p "$out"; out=$(cd "$out" && pwd)
stage="$out/$name"
rm -rf "$stage"; mkdir -p "$stage/bin" "$stage/lib" "$stage/share" "$stage/LICENSES"
exe=OpenDIA; [[ $platform == windows-* ]] && exe=OpenDIA.exe
binary="$build/bin/$exe"
[[ -f "$binary" ]] || binary=$(find "$build" -path '*/bin/*' -name "$exe" -type f -print -quit)
[[ -n "$binary" ]] || { echo "No $exe under $build" >&2; exit 1; }
cp "$binary" "$stage/bin/$exe"
echo "Packaging $binary as $name"

# ---- libraries ------------------------------------------------------------
case "$platform" in
  linux-*)
    # ldd lists the whole dependency tree. Base system libraries come from the user's
    # Linux (glibc, libstdc++); everything else is bundled and found through RUNPATH.
    ldd "$stage/bin/$exe" | awk '$2 == "=>" && $3 ~ /^\// {print $1 " " $3}' | while read -r lib path; do
      case "$lib" in
        linux-vdso*|ld-linux*|libc.so*|libm.so*|libdl.so*|librt.so*|libpthread.so*|libresolv.so*|libutil.so*|libnss_*|libstdc++.so*|libgcc_s.so*) continue ;;
      esac
      cp -L "$path" "$stage/lib/$lib"
    done
    patchelf --set-rpath '$ORIGIN/../lib' "$stage/bin/$exe"
    for lib in "$stage"/lib/*; do chmod u+w "$lib"; patchelf --set-rpath '$ORIGIN' "$lib"; done
    # Every non-system library must now come from the package itself.
    deps=$(env -u LD_LIBRARY_PATH ldd "$stage/bin/$exe")
    if grep -q 'not found' <<<"$deps" || awk '$2 == "=>" && $3 ~ /^\//' <<<"$deps" | grep -v "$stage/" | grep -vqE '^\s*(linux-vdso|ld-linux|libc\.|libm\.|libdl\.|librt\.|libpthread\.|libresolv\.|libutil\.|libnss_|libstdc\+\+|libgcc_s)'; then
      echo "$deps" >&2; echo "Libraries outside the package" >&2; exit 1
    fi
    # The system libraries must be old enough for clusters: RHEL/Rocky 8 has glibc 2.28 and GCC 8's libstdc++
    # (GLIBCXX_3.4.25). Built on manylinux_2_28 (gcc-toolset links newer C++ parts into the binaries), the package
    # needs no more. A build on a newer distribution fails here, not on the user's cluster.
    newest() { for f in "$stage/bin/$exe" "$stage"/lib/*.so*; do objdump -T "$f" 2>/dev/null; done |
      grep -oE "\b$1_[0-9]+(\.[0-9]+)*" | sort -u -V | tail -1; }
    glibc=$(newest GLIBC); glibcxx=$(newest GLIBCXX)
    echo "Needs from the system: $glibc, $glibcxx"
    if [[ $(printf '%s\n' "$glibc" GLIBC_2.28 | sort -V | tail -1) != GLIBC_2.28 ]] ||
       [[ -n $glibcxx && $(printf '%s\n' "$glibcxx" GLIBCXX_3.4.25 | sort -V | tail -1) != GLIBCXX_3.4.25 ]]; then
      echo "The package needs $glibc / $glibcxx: newer than RHEL 8 (GLIBC_2.28, GLIBCXX_3.4.25). Build on manylinux_2_28." >&2
      exit 1
    fi
    ;;
  macos-*)
    # dylibbundler copies every non-system dylib, rewrites install names relative to the
    # executable and ad-hoc signs them (Apple silicon refuses unsigned code).
    args=(-cd -of -b -x "$stage/bin/$exe" -d "$stage/lib" -p @executable_path/../lib/ -s "$build/lib")
    for dir in ${search[@]+"${search[@]}"}; do args+=(-s "$dir"); done
    # dylibbundler asks on stdin for libraries it cannot find; answer "quit" so CI fails instead of hanging.
    dylibbundler "${args[@]}" < <(yes quit)
    # dylibbundler adds its rpath once per @rpath dependency; dyld refuses a file with duplicate LC_RPATH.
    for file in "$stage/bin/$exe" "$stage"/lib/*; do
      chmod u+w "$file"
      for dup in $(otool -l "$file" | awk '$1 == "path" {print $2}' | sort | uniq -d); do
        while [ "$(otool -l "$file" | awk -v p="$dup" '$1 == "path" && $2 == p' | wc -l)" -gt 1 ]; do
          install_name_tool -delete_rpath "$dup" "$file"
        done
      done
    done
    for file in "$stage/bin/$exe" "$stage"/lib/*; do codesign --force --sign - "$file"; done
    # Every non-system library must now come from the package itself.
    if otool -L "$stage/bin/$exe" "$stage"/lib/* | grep -E '^[[:space:]]+/' | grep -vE '^[[:space:]]+/(usr/lib|System)/'; then
      echo "Libraries outside the package" >&2; exit 1
    fi
    ;;
  windows-*)
    # Windows loads DLLs from the executable's folder.
    find "$build/bin" -maxdepth 1 -name '*.dll' -exec cp {} "$stage/bin/" \;
    for dir in ${search[@]+"${search[@]}"}; do
      if [[ -d "$dir" ]]; then find "$dir" -maxdepth 1 -name '*.dll' -exec cp {} "$stage/bin/" \; ; fi
    done
    nethost=$(find "$build" -name nethost.dll -type f -print -quit)
    if [[ -n "$nethost" ]]; then cp "$nethost" "$stage/bin/"; fi
    # The Visual C++ runtime and OpenMP (vcomp140.dll): not every Windows has the redistributable.
    if [[ -n "${VCToolsRedistDir:-}" ]]; then
      redist=$(cygpath -u "$VCToolsRedistDir" 2>/dev/null || echo "$VCToolsRedistDir")
      for dir in "$redist"/x64/Microsoft.VC*.CRT "$redist"/x64/Microsoft.VC*.OpenMP; do
        if [[ -d "$dir" ]]; then cp "$dir"/*.dll "$stage/bin/"; fi
      done
    fi
    [[ -f "$stage/bin/vcomp140.dll" ]] || echo "WARNING: no vcomp140.dll; users without the Visual C++ runtime cannot start OpenDIA." >&2
    rmdir "$stage/lib"
    ;;
esac

# ---- shared data -----------------------------------------------------------
# OpenMS looks for ../share/OpenMS next to the executable. Examples are not needed.
mkdir -p "$stage/share/OpenMS"
(cd "$source/share/OpenMS" && tar -cf - --exclude ./examples .) | (cd "$stage/share/OpenMS" && tar -xf -)
# Generated data such as the PeptDeep models lives in the build tree (build/share/OpenMS or,
# with current OpenMS, build/src/openms/share/OpenMS).
if [[ -d "$build/share/OpenMS" ]]; then cp -R "$build/share/OpenMS/." "$stage/share/OpenMS/"; fi
mkdir -p "$stage/share/OpenMS/models"
find "$build" -path '*/share/OpenMS/models/*.onnx' -type f -not -path "$stage/*" -exec cp {} "$stage/share/OpenMS/models/" \;
if ! ls "$stage"/share/OpenMS/models/peptdeep_*.onnx > /dev/null 2>&1; then
  # An ONNX build without its models cannot predict libraries from FASTA: refuse to package it.
  if ls "$stage"/lib/libonnxruntime* "$stage"/bin/onnxruntime.dll > /dev/null 2>&1; then
    echo "No PeptDeep models in $build; FASTA input would not work." >&2; exit 1
  fi
  echo "WARNING: no PeptDeep models; FASTA input will not work." >&2
fi
# Thermo .raw: the bridge's managed assemblies, looked up in share/OpenMS/openms_thermo_bridge/managed.
managed=$(find "$build" -name ThermoWrapperManaged.runtimeconfig.json -type f -not -path '*/obj/*' -not -path '*/bin/Release/*' -print -quit)
if [[ -n "$managed" ]]; then
  mkdir -p "$stage/share/OpenMS/openms_thermo_bridge/managed"
  cp -R "$(dirname "$managed")/." "$stage/share/OpenMS/openms_thermo_bridge/managed/"
  rm -f "$stage"/share/OpenMS/openms_thermo_bridge/managed/*.pdb
else
  echo "WARNING: no Thermo bridge assemblies; Thermo .raw input will not work." >&2
fi

# ---- .NET runtime for the Thermo bridge ------------------------------------
if [[ -n "$dotnet" ]]; then
  cp -R "$dotnet" "$stage/dotnet"
  rm -rf "$stage/dotnet/sdk" "$stage/dotnet/packs" "$stage/dotnet/templates" "$stage/dotnet/sdk-manifests"
  # Optional LTTng tracing hook: it links liblttng-ust, which few systems have, and makes
  # AppImage tooling (linuxdeploy) fail. .NET skips it when it is absent.
  find "$stage/dotnet" -name 'libcoreclrtraceptprovider.so' -delete
fi

# ---- launchers, installers, licences, version --------------------------------
if [[ $platform == windows-* ]]; then
  cp "$here/launcher/OpenDIA.cmd" "$here/launcher/install.ps1" "$stage/"
else
  cp "$here/launcher/OpenDIA" "$here/launcher/install.sh" "$stage/"
  chmod 755 "$stage/OpenDIA" "$stage/install.sh" "$stage/bin/$exe"
fi
cp "$source/LICENSE" "$stage/LICENSES/OpenMS-LICENSE.txt" 2>/dev/null || true
if [[ -d "$source/cmake/third_party_licenses" ]]; then cp -R "$source/cmake/third_party_licenses" "$stage/LICENSES/third_party"; fi
thermo_license=$(find "$build" \( -iname 'ThermoRawFileReader-License.doc' -o \( -iname 'License.doc' -path '*hermo*' \) \) -print -quit)
if [[ -n "$thermo_license" ]]; then cp "$thermo_license" "$stage/LICENSES/ThermoRawFileReader-License.doc"; fi
if [[ -n "$dotnet" && -f "$dotnet/LICENSE.txt" ]]; then cp "$dotnet/LICENSE.txt" "$stage/LICENSES/dotnet-LICENSE.txt"; fi
openms_ref=$(git -C "$source" rev-parse HEAD 2>/dev/null || echo unknown)
# The prefilled prediction store of this engine (engine/engine.json predictionStore), which the installers download.
VERSION=$version PLATFORM=$platform REF=$openms_ref PIN="$here/engine.json" node -e '
  const pin = JSON.parse(require("fs").readFileSync(process.env.PIN, "utf8"));
  const out = {version: process.env.VERSION, platform: process.env.PLATFORM, openmsRef: process.env.REF};
  if (pin.predictionStore) out.predictionStore = pin.predictionStore;
  console.log(JSON.stringify(out));' > "$stage/engine.json"

# ---- smoke test: the packaged OpenDIA starts from its own folder ---------------
status=0
if [[ $platform == windows-* ]]; then
  (cd "$out" && cmd //c "$name\\OpenDIA.cmd --help" > "$out/help.txt" 2>&1) || status=$?
else
  (cd "$out" && env -u LD_LIBRARY_PATH -u DYLD_LIBRARY_PATH "$stage/OpenDIA" --help > "$out/help.txt" 2>&1) || status=$?
fi
if ((status)) || ! grep -q 'OpenDIA' "$out/help.txt"; then
  cat "$out/help.txt" >&2
  # A crash at start is often a library that the loader cannot find: show what is still looked up through @rpath.
  if [[ $platform == macos-* ]]; then otool -L "$stage/bin/$exe" "$stage"/lib/* | grep -E '^[^[:space:]]|@rpath|@loader_path' >&2 || true; fi
  echo "Packaged OpenDIA did not start (exit $status)" >&2; exit 1
fi
rm -f "$out/help.txt"

# ---- archive -------------------------------------------------------------
if ((archive)); then
  cd "$out"
  if [[ $platform == windows-* ]]; then
    rm -f "$name.zip"; 7z a -tzip -mx=7 "$name.zip" "$name" > /dev/null; file="$name.zip"
  else
    rm -f "$name.tar.gz"; tar -czf "$name.tar.gz" "$name"; file="$name.tar.gz"
  fi
  if command -v sha256sum > /dev/null; then sha256sum "$file" > "$file.sha256"; else shasum -a 256 "$file" > "$file.sha256"; fi
  echo "Wrote $out/$file ($(du -h "$file" | cut -f1))"
fi
