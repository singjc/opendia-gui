#!/bin/bash
#SBATCH -c 16
#SBATCH --mem=256G
#SBATCH -t 48:00:00
# One OpenDIA benchmark set with one released engine. Usage (see benchmarks/README.md):
#   sbatch -J odb-<set>-<version> run.sbatch SET VERSION
# The engine runs in an Ubuntu 24.04 container: the release needs glibc 2.38, and Codon has 2.34.
set -uo pipefail
W=${OPENDIA_BENCH_ROOT:-/nfs/research/juan/singj/opendia/ci-benchmark}
SET=$1; VERSION=$2
E=$W/engines/$VERSION/opendia-engine-$VERSION-linux-x64
O=$W/runs/$VERSION/$SET
test ! -e $O || { echo "exists $O"; exit 1; }
mkdir -p $O
IN=($(ls -d $W/data/$SET/*.raw $W/data/$SET/*.d 2>/dev/null))
X=(); [ $SET = astral ] && X=(-fasta_library:instrument ThermoTOF)
echo "node $(hostname) cpu $(lscpu | grep 'Model name' | sed 's/.*: *//') set $SET engine $VERSION runs ${#IN[@]}"
SC=${TMPDIR:-/tmp}/odb-$SLURM_JOB_ID; mkdir -p $SC
/usr/bin/time -v -o $O.time singularity exec --cleanenv --no-home --home $SC:/tmp --env TMPDIR=/tmp -B $W \
  $W/sif/ubuntu-24.04.sif $E/OpenDIA -in "${IN[@]}" -fasta $W/fasta/hye_fdrbench.fasta "${X[@]}" \
  -out_dir $O -threads 16 > $O.log 2>&1
rc=$?
rm -rf $SC
mkdir -p $W/results/$VERSION
[ $rc = 0 ] && $W/venv/bin/python $W/scripts/evaluate.py $SET $O $W/fasta/hye_fdrbench.fasta $VERSION \
  $W/results/$VERSION/$SET.json
echo "$SET exit=$rc"
exit $rc
