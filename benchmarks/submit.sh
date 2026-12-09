#!/bin/bash
# Start the OpenDIA benchmark for one released engine on Codon. Run as the owner of the benchmark folder:
#   become pst_prd bash submit.sh 0.1.0-alpha.2
# Downloads the engine release, copies these scripts to $W/scripts and submits one job for each set.
set -euo pipefail
W=${OPENDIA_BENCH_ROOT:-/nfs/research/juan/singj/opendia/ci-benchmark}
VERSION=$1
SBATCH=${SBATCH:-/ebi/slurm/codon/bin/sbatch}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p $W/scripts $W/logs $W/engines/$VERSION
cp $here/run.sbatch $here/evaluate.py $here/paired.py $W/scripts/
[ -x $W/venv/bin/python ] || { python3 -m venv $W/venv && $W/venv/bin/pip install -q pandas; }
E=$W/engines/$VERSION
if [ ! -d $E/opendia-engine-$VERSION-linux-x64 ]; then
  wget -q -O $E/engine.tar.gz \
    https://github.com/singjc/opendia-gui/releases/download/engine-v$VERSION/opendia-engine-$VERSION-linux-x64.tar.gz
  tar xzf $E/engine.tar.gz -C $E && rm $E/engine.tar.gz
fi
for set in diapasef exploris astral; do
  $SBATCH --parsable -J odb-$set-$VERSION -o $W/logs/%x.%j.out --chdir=$W $W/scripts/run.sbatch $set $VERSION
done
