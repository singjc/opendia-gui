#!/usr/bin/env python3
"""Score one OpenDIA benchmark set and write one JSON record (see benchmarks/README.md).

Usage: evaluate.py SET OUT_DIR FASTA ENGINE_VERSION RECORD.json

At run q <= 0.01, for each run: target precursors and run-specific protein groups. Entrapment labels (FDRBench
`_p_target` proteins in FASTA) are read only here. FDP of precursors: lower bound, combined and paired (Wen et al.
2025) estimates, with the counts summed over the runs. Quantification: protein groups of one species with a value in
at least 2 runs of each mix; log2 of the mean of mix A over the mean of mix B, median for each species.
"""
import json, math, os, re, sys
from datetime import date

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import paired  # noqa: E402

ALPHA = 0.01
SPLIT = re.compile(r"[;,]")
# Mix A and mix B run names, and the expected log2(A/B) for each species.
SETS = {
    "diapasef": ("Condition_A", "Condition_B", {"Homo sapiens": 0.0, "Saccharomyces cerevisiae": 1.0, "Escherichia coli": -2.0}),
    "exploris": ("E45H50Y5", "E5H50Y45", {"Homo sapiens": 0.0, "Saccharomyces cerevisiae": math.log2(5 / 45), "Escherichia coli": math.log2(45 / 5)}),
    "astral": ("E45H50Y5", "E5H50Y45", {"Homo sapiens": 0.0, "Saccharomyces cerevisiae": math.log2(5 / 45), "Escherichia coli": math.log2(45 / 5)}),
}


def accessions(proteins):
    return [p for p in SPLIT.split(proteins if isinstance(proteins, str) else "") if p]


def quantile(values, p):
    """Linear interpolation between the closest ranks of sorted values."""
    k = (len(values) - 1) * p
    lo = math.floor(k)
    return values[lo] + (values[min(lo + 1, len(values) - 1)] - values[lo]) * (k - lo)


def box(values):
    """Median, quartiles and whiskers (outermost values within 1.5 x IQR) of a list of log2 ratios."""
    if not values:
        return {"median": None}
    v = sorted(values)
    q1, med, q3 = (quantile(v, p) for p in (0.25, 0.5, 0.75))
    iqr = q3 - q1
    lo = min(x for x in v if x >= q1 - 1.5 * iqr)
    hi = max(x for x in v if x <= q3 + 1.5 * iqr)
    return {k: round(x, 3) for k, x in (("median", med), ("q1", q1), ("q3", q3), ("low", lo), ("high", hi))}


def gnu_time(path):
    out, cpu, threads = {}, 0.0, None
    for line in open(path) if os.path.exists(path) else []:
        line = line.strip()
        if line.startswith("Command being timed"):
            match = re.search(r" -threads (\d+)", line)
            threads = int(match.group(1)) if match else None
        elif line.startswith(("User time", "System time")):
            cpu += float(line.rsplit(" ", 1)[1])
        elif line.startswith("Elapsed (wall clock) time"):
            parts = line.rsplit(" ", 1)[1].split(":")
            out["wall_seconds"] = round(sum(float(x) * 60 ** i for i, x in enumerate(reversed(parts))))
        elif line.startswith("Maximum resident set size"):
            out["peak_memory_gb"] = round(int(line.rsplit(" ", 1)[1]) / 1024 ** 2, 1)
    if cpu:
        out["cpu_hours"] = round(cpu / 3600, 2)
    # CPU efficiency: CPU time / (wall time x threads); 1 means every thread was busy for the whole run.
    if cpu and threads and out.get("wall_seconds"):
        out["threads"] = threads
        out["cpu_efficiency"] = round(cpu / (out["wall_seconds"] * threads), 3)
    return out


def stages(path):
    """Seconds of each OpenDIA stage, from the log. Runs: mean per run; the other stages: once for the set."""
    if not os.path.exists(path):
        return {}
    text = open(path, errors="replace").read()

    def seconds(pattern):
        return [float(x) for x in re.findall(pattern, text, re.M)]

    first = lambda pattern: (seconds(pattern) or [None])[0]
    library = {
        "digest": sum(seconds(r"^FASTA(?: candidates)?:.* seconds=([\d.]+)")),
        "prediction": sum(seconds(r"^FASTA (?:RT|1/K0):.* seconds=([\d.]+)")),
        "survey": first(r"^FASTA survey library:.* seconds=([\d.]+)"),
    }
    total = first(r"^FASTA library: total seconds=([\d.]+)")
    runs = len(seconds(r"^Run complete:.* seconds=([\d.]+)"))
    out = {}
    if total is not None:
        library = {k: v for k, v in library.items() if v is not None}
        library["write"] = total - sum(library.values())
        out["library"] = {"seconds": total, **library}
    if runs:
        cross_total = sum(seconds(r"^Scoring: pass=cross_run .*run total seconds=([\d.]+)"))
        run_total = sum(seconds(r"^Run complete:.* seconds=([\d.]+)")) - cross_total
        calibration = sum(seconds(r"^Calibration fit:.* seconds=([\d.]+)"))
        search = sum(seconds(r"^Search: pass=(?!cross_run)\S+ .*? seconds=([\d.]+)"))
        scoring = sum(seconds(r"^Scoring: pass=(?!cross_run)\S+ .*? seconds=([\d.]+);"))
        out["first_pass"] = {"seconds": run_total / runs, "calibration": calibration / runs, "search": search / runs,
                             "scoring": scoring / runs, "other": (run_total - calibration - search - scoring) / runs}
        if cross_total:
            search = sum(seconds(r"^Search: pass=cross_run .*? seconds=([\d.]+)"))
            scoring = sum(seconds(r"^Scoring: pass=cross_run .*? seconds=([\d.]+);"))
            out["cross_run"] = {"seconds": cross_total / runs, "search": search / runs, "scoring": scoring / runs,
                                "other": (cross_total - search - scoring) / runs}
        parallel = seconds(r"^Parallel runs: (\d+)")
        out["parallel_runs"] = int(max(parallel)) if parallel else 1
    reports = re.search(r"^QPX and reports: seconds=([\d.]+) quantify_s=([\d.]+) qpx_s=([\d.]+) reports_s=([\d.]+)", text, re.M)
    if reports:
        out["reports"] = dict(zip(("seconds", "quantify", "qpx", "tables"), map(float, reports.groups())))
    return {"stages": json.loads(json.dumps(out), parse_float=lambda x: round(float(x), 1))} if out else {}


def main(set_name, out_dir, fasta, version, record_path):
    mix_a, mix_b, expected = SETS[set_name]
    species = {}
    for head, _ in paired.read_fasta(fasta):
        acc = head.split("|")[1] if "|" in head else head.split()[0]
        m = re.search(r" OS=(\S+ \S+)", head)
        species[acc] = m.group(1) if m else "?"
    pairs = paired.pair_map("protein", fasta)
    target_of = {e: t for t, e in pairs.items()}

    t = pd.read_csv(os.path.join(out_dir, "precursors.tsv"), sep="\t", dtype={"decoy": str, "proteins": str},
                    usecols=["run", "sequence", "unmodified_sequence", "charge", "proteins", "discriminant_score",
                             "run_q_value", "decoy"])
    t = t[(t.decoy == "false") & t.discriminant_score.apply(lambda s: math.isfinite(s) and s > -1e29)].copy()
    t["pep"] = t.unmodified_sequence.str.replace("I", "L")
    t["k"] = t.sequence.map(paired.nmods)
    t["e"] = t.proteins.map(lambda p: paired.is_entrap(p if isinstance(p, str) else ""))
    t = t.sort_values("discriminant_score", ascending=False).drop_duplicates(["run", "pep", "charge", "k"])

    runs, n_t, n_e, one, two = [], 0, 0, 0, 0
    for run, rows in t.groupby("run"):
        best = {(r.pep, r.charge, r.k): (r.discriminant_score, r.run_q_value) for r in rows[~rows.e].itertuples()}
        acc = rows[rows.run_q_value <= ALPHA]
        for r in acc[acc.e].itertuples():
            hit = best.get((target_of.get(r.pep), r.charge, r.k))
            if hit is None or hit[1] > ALPHA:
                one += 1
            elif r.discriminant_score > hit[0]:
                two += 1
        runs.append({"run": run, "precursors": int((~acc.e).sum())})
        n_t += int((~acc.e).sum())
        n_e += int(acc.e.sum())
    n = n_t + n_e

    g = pd.read_csv(os.path.join(out_dir, "protein_groups.tsv"), sep="\t", dtype={"decoy": str, "proteins": str})
    g = g[(g.decoy == "false") & (g.inference_context == "run-specific") & (g.run_q_value <= ALPHA)]
    g["e"] = g.proteins.map(lambda p: paired.is_entrap(p if isinstance(p, str) else ""))
    for item in runs:
        item["protein_groups"] = int((~g[g.run == item["run"]].e).sum())
    pg_e, pg_n = int(g.e.sum()), len(g)

    matrix = pd.read_csv(os.path.join(out_dir, "protein_group_matrix.tsv"), sep="\t", dtype={"proteins": str})
    a_cols = [c for c in matrix.columns if mix_a in c]
    b_cols = [c for c in matrix.columns if mix_b in c]
    passed = set(g[~g.e].protein_group)
    quant = {}
    sub = matrix[matrix.protein_group.isin(passed)]
    cvs = {"A": [], "B": []}
    for name, exp in expected.items():
        values = []
        for _, row in sub.iterrows():
            names = {species.get(acc, "?") for acc in accessions(row.proteins)}
            if names != {name}:
                continue
            va = [x for x in row[a_cols] if pd.notna(x) and x > 0]
            vb = [x for x in row[b_cols] if pd.notna(x) and x > 0]
            for mix, v in (("A", va), ("B", vb)):
                if len(v) >= 2:
                    mean = sum(v) / len(v)
                    cvs[mix].append(math.sqrt(sum((x - mean) ** 2 for x in v) / (len(v) - 1)) / mean)
            if len(va) >= 2 and len(vb) >= 2:
                values.append(math.log2((sum(va) / len(va)) / (sum(vb) / len(vb))))
        quant[name] = {"expected": round(exp, 3), **box(values), "protein_groups": len(values)}
    # Precision: the median coefficient of variation of the protein groups in each mix (at least 2 values).
    precision = {f"median_cv_{mix}": round(quantile(sorted(v), 0.5), 4) if v else None for mix, v in cvs.items()}

    # The OpenMS commit of the engine, from engine.json in the release (out_dir is <root>/runs/<version>/<set>).
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(out_dir))))
    engine_json = os.path.join(root, "engines", version, f"opendia-engine-{version}-linux-x64", "engine.json")
    openms = json.load(open(engine_json)).get("openmsRef", "")[:10] if os.path.exists(engine_json) else None
    record = {
        "set": set_name, "engine": version, "openms": openms, "date": date.today().isoformat(), "runs": len(runs),
        "precursors_per_run": round(n_t / len(runs)) if runs else 0,
        "protein_groups_per_run": round(sum(r["protein_groups"] for r in runs) / len(runs)) if runs else 0,
        "fdp_precursors_paired": round((n_e + one + 2 * two) / n, 4) if n else None,
        "fdp_precursors_combined": round(2 * n_e / n, 4) if n else None,
        "fdp_protein_groups_combined": round(2 * pg_e / pg_n, 4) if pg_n else None,
        "quant": quant, **precision, **gnu_time(out_dir.rstrip("/") + ".time"), **stages(out_dir.rstrip("/") + ".log"), "per_run": runs,
    }
    json.dump(record, open(record_path, "w"), indent=1)
    print(json.dumps({k: v for k, v in record.items() if k != "per_run"}))


if __name__ == "__main__":
    main(*sys.argv[1:6])
