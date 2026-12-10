#!/bin/bash
#SBATCH -c 16
#SBATCH --mem=256G
#SBATCH -t 48:00:00
# One OpenDIA benchmark set with one released engine. Usage (see benchmarks/README.md):
#   sbatch -J odb-<set>-<version> run.sbatch SET VERSION
# The engine runs in an Ubuntu 24.04 container: the release needs glibc 2.38, and Codon has 2.34.
# The threads are the CPUs of the job (sbatch -c, default 16). With other than 16, the run folder and the result
# file end in -t<threads>, so that they do not replace the reference results.
set -uo pipefail
W=${OPENDIA_BENCH_ROOT:-/nfs/research/juan/singj/opendia/ci-benchmark}
SET=$1; VERSION=$2
E=$W/engines/$VERSION/opendia-engine-$VERSION-linux-x64
T=${SLURM_CPUS_PER_TASK:-16}
TAG=$SET; [ $T = 16 ] || TAG=$SET-t$T
O=$W/runs/$VERSION/$TAG
test ! -e $O || { echo "exists $O"; exit 1; }
mkdir -p $O
IN=($(ls -d $W/data/$SET/*.raw $W/data/$SET/*.d 2>/dev/null))
X=(); [ $SET = astral ] && X=(-fasta_library:instrument ThermoTOF)
echo "node $(hostname) cpu $(lscpu | grep 'Model name' | sed 's/.*: *//') set $SET engine $VERSION runs ${#IN[@]}"
SC=${TMPDIR:-/tmp}/odb-$SLURM_JOB_ID; mkdir -p $SC
RUN=(singularity exec --cleanenv --no-home --home $SC:/tmp --env TMPDIR=/tmp --env OPENDIA_TELEMETRY=0 -B $W $W/sif/ubuntu-24.04.sif $E/OpenDIA)
# --cleanenv drops SLURM's memory request, so engines that size parallel runs by memory get it as -memory_limit.
M=(); "${RUN[@]}" --help 2>&1 | grep -q -- -memory_limit && M=(-memory_limit $((${SLURM_MEM_PER_NODE:-262144} / 1024)))
/usr/bin/time -v -o $O.time "${RUN[@]}" -in "${IN[@]}" -fasta $W/fasta/hye_fdrbench.fasta "${X[@]}" "${M[@]}" \
  -out_dir $O -threads $T > $O.log 2>&1
rc=$?
rm -rf $SC
mkdir -p $W/results/$VERSION
[ $rc = 0 ] && $W/venv/bin/python $W/scripts/evaluate.py $SET $O $W/fasta/hye_fdrbench.fasta $VERSION \
  $W/results/$VERSION/$TAG.json
echo "$TAG exit=$rc"
exit $rc
