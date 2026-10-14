cd /home/sing/Documents/github/opendia-gui

ENGINE="/home/sing/Documents/github/openms-build/bin/OpenDIA"
DATA_ROOT="/home/sing/Documents/datasets"
OUTPUT_ROOT="$HOME/opendia-browser-jobs"

if [ -x "$ENGINE" ]; then
  node --experimental-strip-types \
    scripts/start-web-analysis.mjs \
    --engine "$ENGINE" \
    --data-root "$DATA_ROOT" \
    --output-root "$OUTPUT_ROOT"
else
  echo "OpenDIA executable not found: $ENGINE"
  echo "Set ENGINE to the location of your compiled OpenDIA binary."
fi
