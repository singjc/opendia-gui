# OpenDIA, step by step

*How the library-free OpenDIA workflow analyses one diaPASEF run, and how it differs from OpenSWATH.*
Written 3 December 2026. A typeset version with the same content: [OpenDIA_explained.pdf](OpenDIA_explained.pdf).

## About this document

This document follows one real diaPASEF run through every stage of OpenDIA. All figures are made from that run, from
the files OpenDIA wrote, and from the raw `.d` data. The code references point to the OpenDIA sources in
`src/topp/OpenDIA` of [OpenMS](https://github.com/OpenMS/OpenMS) (paths below are relative to that directory), as of
OpenMS commit `fceaaeb776`.

**Data.** HeLa, 200 ng, Evosep 200 samples per day, timsTOF diaPASEF
(`20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.d`). The gradient is short: 5.6 minutes of
acquisition.

**FASTA.** A full human FASTA run takes about 45 minutes and 34 GB of RAM on this machine, which is more than half of
the free memory that was available. To stay inside the resource limit, OpenDIA was run once on a random subset of
5,000 of the 20,431 reviewed human proteins (seed 7). The prefilter size K was scaled with the library: 400,000 pairs
for 849,408 candidate pairs, about the same fraction as the default K = 1.6 M on the full FASTA. Everything else used
the defaults. The run took 77 minutes wall time (60 of them for PeptDeep prediction on 8 threads) and 7 GB peak RAM.
The command was:

```
OpenDIA -in <run>.d -fasta human_subset5k.fasta -fasta_library:prefilter_pairs 400000 \
  -fasta_library:survey_features -report:features_out -report:peakmaps_out \
  -out_dir out -threads 8 -debug 3
```

Because the protein set is only about a quarter of the proteome, the ID counts in this document are smaller than for a
full human search. For reference, the earlier full benchmark run on the same file with `human_fdrbench.fasta`
reported 20,614 precursors at 1 % FDR.

**Two example precursors** are followed through every step:

* **A**: `SYELPDGQVITIGNER/2+` (actin, P60709/P63261). A strong, clean peptide. It is also a member of the
  calibration panel.
* **B**: `VAEQTPLSALYLASLIK/2+` (P30837). A median-abundance peptide (area about 3,500, close to the median of all
  IDs). It is not in the calibration panel, and its best survey peak is not the peak that is finally reported.

## 1. Overview: OpenDIA next to OpenSWATH

![The OpenDIA FASTA workflow (left) and the classic OpenSWATH assay-library workflow (right). The OpenDIA boxes name
the main functions that do each step.](figs/fig1_overview.png)

OpenSWATH is a *targeted* extraction tool. It needs an assay library (from a DDA search or from an external
prediction), it extracts one chromatogram for every transition of every assay, picks peak groups on those
chromatograms, computes subscores, and leaves the statistics to an external tool (PyProphet, or Percolator). It is
built from many reusable OpenMS classes (`ChromatogramExtractor`, `MRMTransitionGroupPicker`,
`MRMFeatureFinderScoring`, `DIAScoring`, `SwathMapMassCorrection`, and so on, in
`src/openms/source/ANALYSIS/OPENSWATH`).

OpenDIA is a single tool that goes from a FASTA file (or a library) to q-values and quantities in one command. It is
deliberately independent of OpenSWATH: the test `test/no_openswath.cmake` fails the build if the OpenDIA core
includes any OpenSWATH header. The main ideas are:

1. **Library from FASTA.** In silico digestion, one pseudo-reversed decoy per target, and PeptDeep (ONNX) predictions
   of RT, CCS (as 1/K0) and fragment intensities.
2. **Identification-free calibration.** RT, fragment m/z and 1/K0 are calibrated from the data with target-decoy
   statistics on a panel of library peptides. No iRT peptides and no prior search are needed.
3. **A survey and a prefilter.** A first cheap search of all candidate pairs keeps the K most promising pairs, chosen
   by a statistic that treats a target and its decoy alike.
4. **A streaming search.** The spectra are read once, in RT order. Each spectrum is matched against all precursors
   whose isolation window and RT window cover it. No chromatogram file is ever built.
5. **Built-in scoring.** About 49 features per candidate peak, a cross-fitted neural network with self-training, a
   gradient boosting rescoring round, and paired target-decoy q-values.
6. **A second pass.** An RT correction learned from the run's own IDs, then search and scoring again with a narrower
   RT window.

## 2. The raw data

![Left: one MS1 frame (RT 166 s) as m/z against 1/K0, with the 24 diaPASEF isolation windows drawn on top. Windows
with the same number are acquired in the same MS2 frame. Right: one MS2 frame of window group 4. The three
horizontal bands are the three isolation windows of that frame, each at a different 1/K0 range.](figs/fig2_windows.png)

The run has 346 MS1 frames and 2,763 MS2 frames over 337 s. The method has 8 window groups. Each MS2 frame holds
3 isolation windows of 25 m/z, placed at different 1/K0 ranges along the charge 2 and charge 3 precursor clouds, so
24 windows cover m/z 400 to 1000 in total. A full cycle (1 MS1 frame plus 8 MS2 frames) takes 0.98 s. A peptide
elution peak is only a few seconds wide on this gradient (the median calibration peak FWHM is 2.0 s), so each
peak has only a few points per fragment.

Each MS2 frame is a 2D image: fragment m/z against 1/K0. A fragment of a precursor appears at the precursor's
1/K0, spread over many TIMS scans. OpenMS reads each window of each frame as one spectrum with a per-peak 1/K0
array (8,289 spectra in this run). OpenDIA uses that array directly: in `StreamSearch::consumeSpectrum_`
(`source/extraction/Search.cpp`), "a fragment's value in a scan is the sum of the points inside its m/z and 1/K0
window". OpenSWATH instead extracts a chromatogram per transition, with an optional ion mobility window per
transition.

## 3. The library from FASTA

### 3.1 Candidates: digestion and decoys

`enumerateCandidates` (`source/library/preparation/FastaLibrary.cpp`) digests each protein with OpenMS (Trypsin/P,
1 missed cleavage, length 7 to 30, fixed Carbamidomethyl (C), up to one Oxidation (M)). Each target peptidoform gets
one pseudo-reversed decoy (`pseudoReverse` in `DecoySequences.cpp`: all residues but the last are reversed, then a
C-terminal K and R are swapped, so `SYELPDGQVITIGNER` becomes `ENGITIVQGDPLEYSK`). A target is dropped if it has no admissible decoy or if its decoy equals another sequence. A target-decoy
pair is kept at each charge 2 to 4 at which the target m/z is in 400 to 1200.

On this FASTA the log shows:

| step | count |
|---|---:|
| proteins | 4,998 |
| peptides after digestion | 327,328 |
| target peptidoforms | 428,412 |
| target-decoy pairs (all charges) | 849,408 |
| dropped: no decoy / decoy collision | 315 / 47 |

The library holds only complete pairs, so every later step can compare a target directly with its own decoy.

### 3.2 PeptDeep prediction

`predictCoordinates` runs the PeptDeep RT model for each peptidoform (835,112 predictions, 227 s) and the CCS model
for each precursor (1,698,816 predictions, 488 s). The library RT is 100 x the PeptDeep RT. This scale is arbitrary:
the calibration only needs a monotone relation. CCS is converted to 1/K0, because the run is a Bruker `.d`
(`-fasta_library:library_im auto`).

Then `writeSurveyLibrary` runs the PeptDeep MS2 model once for every pair (811,032 pairs, 2,591 s, the slowest step of
the whole run). Fragments are b and y ions of ordinal 3 or more, fragment charge up to min(2, z - 1), m/z 200 to 1800.
The survey library holds the 6 most intense fragments of each precursor, and a side file holds fragments 7 to 12.
The first 38,376 pairs of the survey library are the **calibration panel**: charge 2, no variable modification, no
missed cleavage, length 7 to 20, chosen with an even stride over predicted RT (`calibrationPanel`).

![Left: the candidate targets by peptide length and charge. Middle: PeptDeep library RT against the observed apex RT
of the 7,630 precursors identified at 1 % FDR. Right: PeptDeep 1/K0 against the observed MS1 1/K0 at the apex
(intensity-weighted, from the exported peak maps).](figs/fig3_library.png)

The predicted RT is clearly monotone in the observed RT, but not linear (Pearson r = 0.975). This is why OpenDIA fits
a monotone, piecewise RT map rather than a straight line. The predicted 1/K0 is almost exact (r = 0.997), with a
small offset that the calibration removes.

![Predicted (blue, up) against observed (orange, down) fragment intensities for the two examples. Observed values are
the raw diaPASEF signal summed over the final peak, extracted with the calibrated m/z and 1/K0 windows. The first 6
fragments are used by the survey and the search. Fragments 7 to 12 are only used for scoring.](figs/fig3b_fragments.png)

For both examples the predicted and observed fragment patterns agree well (cosine 0.89). The largest difference in
A is y12, which PeptDeep predicts weaker than observed. In B, y9 is observed stronger than predicted. This is
normal, and it is why OpenDIA scores many separate features instead of a single spectral match.

## 4. Calibration

Calibration (`CalibrationCollector`, `source/calibration/Calibration.cpp`) is done once per run, on the calibration
panel only (38,376 targets and their 38,376 decoys). It does not use any identification. It reads every spectrum
once, collects native-scan traces of the 6 survey fragments of every panel precursor over the whole run, and then fits
in four stages (function `CalibrationCollector::calibrate`):

* **Stage 1a, RT map from the target excess.** Each decoy is placed at its target's library RT. In the plane (library
  RT, run RT) the decoy candidates show where chance co-elution falls; the excess of target candidates over decoy
  candidates is the density of true peaks. A dynamic program finds the nondecreasing path through the bins with the
  largest summed excess. This finds the map even when no single precursor stands out.
* **Stage 1b and 1c, spread and anchors.** The spread of true peaks around the map is fitted with an EM mixture
  (Gaussian signal plus a decoy-shaped background). Then, per panel member, the strongest candidate near the map is
  ranked by a score p-value among the decoys plus an RT log-likelihood ratio, and accepted by paired target-decoy
  competition at 5 % FDR (921 targets here, 45 decoys above the cut).
* **Stage 2** is an identification-free latent peak or no-peak mixture over all target candidates (63 EM iterations
  here). It is logged and stored, but stage 3 centres its window on the stage-1 map.
* **Stage 3** repeats the anchor search inside a narrow window (plus or minus 30.4 s) around the stage-1 map, with the
  same paired competition (943 anchors).
* **Stage 4** fits the final models on the anchors: an isotonic RT map (130 knots), the RT tolerance from an EM fit
  of the residual spread, the fragment mass offset and tolerance, a line for 1/K0, and a cap for peak boundaries.

![Calibration results. Top left: the final isotonic RT map (red) with the search window (shaded), the stage-1 map
(dashed), and the IDs of the final result for reference (blue: IDs that are panel members). Top right: RT residuals
of all 1 % FDR IDs to the map; the dashed lines are the search tolerance. Bottom left: fragment mass errors at the
apex of all IDs (from the exported peak maps), with the fitted offset (black) and tolerance (red). Bottom right:
1/K0 residuals to the fitted line, with the calibrated tolerance (red) and the narrower window used by the search
(orange).](figs/fig4_calibration.png)

The fitted values from `<run>.calibration.json`:

| quantity | value |
|---|---|
| anchors used | 924 |
| RT map | isotonic, 130 knots, R^2 = 0.993, cross-validated sigma 6.4 s |
| RT tolerance (half width) | 32.4 s (9.6 % of the run) |
| MS2 m/z offset, tolerance | +0.42 ppm, plus or minus 7.29 ppm |
| 1/K0 line | run = 0.040 + 0.974 x library |
| 1/K0 tolerance | plus or minus 0.0445; the search uses 0.6 x this = 0.0267 |
| peak boundary cap | 1.36 half widths at half maximum |

Two points are worth noting. First, the RT tolerance is not a fixed multiple of a sigma. It comes from the EM fit of
the spread of score-selected target winners against decoy winners, which avoids the bias of using the anchors
themselves (anchors are chosen partly for a small residual). Second, the mass tolerance is the point where a centroid
becomes more likely background than signal ("signal_background_crossing" model), not a sigma multiple.

The peak boundary cap is estimated from the anchors' own traces: how far a peak side extends before its scans look
more like background than like the apex fragment pattern.

![Share of scans that still look like signal, as a function of the distance from the apex in half widths. The red
line is the fitted cap used by the peak picker.](figs/fig4b_boundary.png)

In OpenSWATH the equivalent step uses iRT peptides (spiked or endogenous) with a linear or LOWESS fit, and
`SwathMapMassCorrection` for m/z and ion mobility. OpenDIA needs no special peptides: the panel is just a part of
the predicted library, and the target-decoy competition decides which peaks are trusted.

## 5. The FASTA survey and the prefilter

### 5.1 The streaming candidate search

The survey is the normal calibration plus the normal candidate search, with no extraction and no scoring
(`RunAnalysis::survey`, `source/workflow/Workflow.cpp`). The search is `StreamSearch` (`source/extraction/Search.cpp`):

1. **Setup.** All fragment queries of all precursors are flattened and sorted by m/z. Each precursor gets a close
   time: the end of its RT window (calibrated library RT plus the RT tolerance).
2. **One pass over the spectra.** For each spectrum, `consumeSpectrum_` finds its isolation windows (a "lane").
   Each lane knows its member precursors (precursor m/z inside the window). The spectrum's points are batched and
   matched in parallel (`flushBatch_`, `matchChunk_`) to the fragment queries whose precursor's RT window covers this
   scan. A match must be inside the calibrated ppm window and inside the 1/K0 window around the calibrated precursor
   1/K0. Matching points are summed per fragment and scan.
3. **Close and pick.** As soon as the stream has passed a precursor's RT window, `closeCandidates_` builds its
   matrix (scans x fragments, zero where nothing matched) and calls `pickXicPeaks` (`source/extraction/PeakPicker.cpp`).
   The memory for that precursor is then released. This is why OpenDIA never needs the whole set of chromatograms in
   memory at once.

The peak picker works on the **consensus** trace (the plain sum of the fragment traces), smoothed once with a
[1 2 1]/4 kernel. It finds local maxima, merges a maximum into its neighbour while the valley between them stays
above half of the lower one, and walks outward to the boundaries (stopping at a rise or at 5 % of the apex). For each
peak it computes the **co-elution**: for each fragment, the Pearson correlation of its trace with the sum of the
*other* fragments over the peak region (at least 2 scans each side of the apex), clipped at 0, and summed over
fragments. With 6 fragments the maximum is 6. Up to 5 peaks per precursor are kept, best co-elution first, and a peak
needs at least 3 supporting fragments.

On this run the survey searched all 1,686,056 survey-library precursors in 180 s and found 6.1 million candidate peaks.

![Survey XICs of the 6 survey fragments, as the search builds them from the raw data (sum of points inside the
calibrated m/z and 1/K0 windows, one point per MS2 frame). Each panel spans the full RT search window around the
precursor's own calibrated library RT (dotted line). Red lines mark the peaks found by the survey, with their rank (#)
and co-elution (c). Top: example A and its decoy. Bottom: example B and its decoy.](figs/fig5_survey_xics.png)

Example A shows what a clear identification looks like: one dominant peak, 6.8 s after the predicted RT, where all 6
fragments rise and fall together (co-elution 5.97 out of 6). Two small earlier bumps (#1 and #2) also have high
co-elution (5.94 and 5.68), because co-elution measures the shape agreement of the fragments, not the size of the
peak. All three are kept as candidates, and the scoring in section 6 separates them. Its decoy only finds noise: the
best decoy peak has co-elution 3.25, and the intensities are 1,000 times lower.

Example B is harder. Its best survey peak by co-elution (#0, c = 2.69, at -3.2 s) is a small bump, while the narrow
peak at +0.8 s (#1, c = 1.99) is the true one: it has all 6 fragments but only 2 scans, which limits the correlation.
The survey keeps both. The final search and scoring (section 6) choose #1. This shows why the search keeps up to 5
peaks per precursor instead of only the best one.

### 5.2 The survey statistic and the top-K cut

For each pair, the raw survey statistic is the largest co-elution of its target **or** its decoy
(`<stem>.survey.<key>.tsv`, columns `target_coelution`, `decoy_coelution`, `statistic`). Using the maximum of the
two makes the selection symmetric: a pair is kept because something in the data looks like either member, never
because it is a target. A null pair keeps its target and decoy exchangeable, so the later target-decoy FDR stays
valid.

The statistic is then pooled (`pooledStatistic` in `FastaLibrary.cpp`):

* the pair gets the largest statistic of its charge siblings (same target modified sequence), plus
* 0.5 x the protein evidence: the largest, over the pair's proteins, of the mean of that protein's top 3 pair
  statistics.

Both terms use only target attributes (sequence and proteins), so the pooling is still symmetric in target and
decoy. `selectPairs` keeps the K pairs with the largest pooled statistic above 0 (ties broken by an FNV-1a hash of
the target ID). The calibration panel is always kept.

![Left: best survey co-elution of targets and decoys. They overlap for most pairs, but targets have a long tail of high
co-elution that decoys do not have. Middle: target against decoy co-elution per pair; the statistic is the larger of
the two. Right: the pooled statistic sorted by rank, with the cut at K = 400,000.](figs/fig5b_prefilter.png)

| | example A | example B |
|---|---:|---:|
| target / decoy co-elution | 5.97 / 3.25 | 2.69 / 2.10 |
| pair statistic | 5.97 | 2.69 |
| pooled statistic | 8.97 | 5.52 |
| rank among 849,408 pairs | 80 | 29,416 |

Example B is a good case for pooling: its own statistic (2.69) is below the pooled cut (3.96), but sibling and protein
evidence lift it to 5.52, well inside the kept set. Without pooling it might have been lost.

The log reports that 415,893 of 849,408 pairs were kept. A Python re-implementation of the pooling on the survey TSV
gives 419,377 kept pairs, which agrees to within 1 %; the small difference comes from details (such as how pairs
missing from the survey library and the panel are counted) that the re-implementation does not copy exactly.

`writeFinalLibrary` then writes the final library from the survey library's PeptDeep MS2 (no second prediction): the
top 12 fragments of each member of each kept pair. A pair is dropped if a member has fewer than 3 fragments. The final
library holds 381,414 pairs (762,828 precursors, 7.8 million fragments). The search uses the top 6
(`<stem>.library.search.parquet`) and scoring uses the top 12 (`<stem>.library.parquet`).

## 6. The final search and the evidence

On the final library, OpenDIA runs the per-run analysis (`RunAnalysis::run`):

1. **Calibration** again (the panel is the same, so the result is the same here).
2. **Candidate search** with the same `StreamSearch`: 3.0 million candidate peaks.
3. **Population.** Every candidate of each target-decoy pair whose best candidate has at least 3 supporting fragments
   becomes a "window" to score: 2.92 million windows for 642,382 precursors.
4. **Evidence pass** (`TraceCollector` in `source/extraction/Traces.cpp`, and `FragmentGrid`). One more pass over the
   spectra (replayed from a run-local cache) collects, per window: 6 fragment traces at plus or minus 10 ppm, the
   apex b and y ion counts, the MS1 isotope traces (M0 to M2), and the 12-fragment grid of every window. Windows
   are processed in groups so that a grid is only held in memory while its isolation window is open.
5. **Features** (`source/features/PeakFeatures.cpp`, `Interference.cpp`): 45 features in the first pass, 49 in the
   second. They are grouped as search features, boundary features, b/y ion counts, 12-fragment evidence, fragment
   deficit, shared-signal interference, the evidence block (mass errors, MS1 co-elution and isotopes, areas, 1/K0
   centroid and co-elution), a matched filter (`mt_*`), charge-state sibling features (`s_*`), and in the second pass
   the claim-competition features (`cc_*`).

![Final peaks of the two examples. Left: the 12 scoring fragments (solid: the 6 search fragments; dashed with *: the
extra 6) around the winning window, the final boundaries (green), the other candidate windows of the same precursor
(grey), and the MS1 isotope traces (grey, right axis). Right: the library spectrum against the observed apex spectrum
of the 12 fragments.](figs/fig6_final_peaks.png)

For A the picture is simple. Only 2 candidate windows remain in the second pass, because the refined RT window
(25.4 s) no longer reaches the earliest bump. The winner is a single sharp peak with all 12 fragments and a strong MS1 trace at the same time. The
final boundaries (242.0 to 246.9 s) are capped by the boundary model and do not include the tail.

For B, five candidate windows are scored. Two of them have intense signal on a single fragment (y5 near 302 s, and
interference on the MS1 trace near 290 s). The winning window at 312.6 s is the one where the fragment pattern
matches the library, the MS1 trace co-elutes, and the RT is 3.5 s from the prediction. It is the survey's peak #1.

![Twelve of the scorer features. Orange: decoys (the window kept per decoy precursor). Blue: targets at 1 % FDR. The
vertical lines are the values of the winning windows of A (red) and B (magenta).](figs/fig6b_features.png)

No single feature separates targets from decoys. Example A is extreme on almost every feature. Example B is weaker on
several (12-fragment co-elution 0.71, 1/K0 co-elution 0.33, no y-ion series at the apex, half of its signal
explained by other precursors), but strong on library correlation, MS1 co-elution and RT error. The combination of
many weak signals is what the scorer learns.

## 7. Scoring and FDR

Scoring is `OpenDIA::CrossFitScorer` (`source/scoring/Scorer.cpp`):

* **Folds.** Windows are split into three folds by peptide family (the unmodified target sequence; a decoy, the
  charge states and the modified forms of a peptide share a fold). Each fold is scored by a model trained on the other
  two, so no window is scored by a model that saw it.
* **Seeds.** The first model is trained on seeds from calibration: the windows of the calibration anchors as
  positives and decoy windows as negatives (908 positives and 6,901 negatives here).
* **Model.** A small network (64 hidden units, 16-dimensional embedding) with a decoy-whitened readout. Features are
  standardised on the training folds.
* **Self-training.** Two rounds: the model scores the training folds, paired target-decoy competition gives q-values,
  and the next model is trained on targets at q <= 0.15, then q <= 0.05, against all decoy pair winners (about 4,400
  positives against 212,000 negatives per fold in the log).
* **One window per precursor.** The window with the largest linear part of the score keeps its score; the others are
  masked. Scores are then calibrated on the decoy tail (`calibrateTail`), and q-values come from **pooled paired
  target-decoy competition** (`pooledPairedTDC`): each target competes with its own decoy, and only pair winners are
  counted.
* **Sibling rescoring.** The charge-state sibling features are computed from these out-of-fold scores and the network
  is trained again.
* **GBM rescoring.** Three cross-fitted histogram gradient boosting rounds (`source/scoring/GBM.cpp`) on the final
  features, trained on q <= 0.01 targets against all windows of the hardest 2 % of decoy precursors. These scores and
  q-values are final.

After the first pass, `RunAnalysis::refineRT_` fits a ridge RT correction on sequence composition from the run's own
q <= 0.01 targets (7,148 here). It reduced the 95th percentile of the RT residual from 21.1 s to 16.5 s, and the RT
tolerance from 32.4 s to 25.4 s. The search, evidence pass and scoring then run a second time. In this second pass a
strong first-pass result (pair winner at q <= 0.01) can **claim** shared fragment signal from a weaker candidate of
another peptide family. This adds the four `cc_*` features. Targets and decoys follow the same rule.

![Left: final score of the kept window of every precursor, targets against decoys, with the 1 % FDR threshold.
Middle: target precursors against the q-value threshold, for the final score and for the network score alone. Right:
the ID counts at 1 % FDR.](figs/fig7_scores.png)

The score distribution shows the classic shape: decoys and most targets overlap at low scores (precursors that are
not in the sample), and a second target mode at high scores holds the identified peptides. Examples A and B both sit
at the very top (scores 13.6 and 14.1, q = 0.0003).

| level (run-specific, 1 % FDR) | count |
|---|---:|
| precursors, first pass | 7,148 |
| precursors, final (after RT refine and second pass) | 7,630 |
| precursors, network score only (final pass) | 7,055 |
| peptides (modified sequences) | 4,913 |
| proteins | 882 |

The GBM round adds about 8 % over the network alone, and the RT refine with the second pass adds about 7 % over the
first pass. Peptide and protein q-values come from OpenDIA's own `EntityInference`
(`source/results/EntityInference.cpp`), which re-implements the PyProphet method (Rosenberger et al. 2017) with its
default settings, using only OpenMS's general statistics code.

## 8. Main differences from OpenSWATH

| aspect | OpenSWATH | OpenDIA |
|---|---|---|
| input | assay library (PQP, TSV, TraML) | FASTA (library built in the tool) or a PQP/Parquet library |
| library coordinates | from DDA or an external predictor, in iRT units | PeptDeep RT, CCS and MS2 (ONNX) on the fly, any monotone RT scale |
| decoys | `OpenSwathDecoyGenerator`, before the run | one pseudo-reversed decoy per target; the library holds complete pairs only |
| library size control | none: the whole library is searched | survey plus top-K prefilter by max(target, decoy), pooled over siblings and proteins |
| RT calibration | iRT peptides, linear or LOWESS | panel of library peptides, target-decoy excess map, isotonic fit, EM-fitted tolerance |
| m/z and 1/K0 calibration | `SwathMapMassCorrection` on the iRT peptides | from the same anchors: ppm offset with signal/background tolerance, 1/K0 line |
| signal extraction | one chromatogram per transition (`ChromatogramExtractor`) | streaming search: spectra read once, matched to all open precursors, native-scan traces |
| diaPASEF | ion mobility window per transition, optional | sum of all points in the m/z and 1/K0 window per scan; per-peak 1/K0 used directly |
| peak picking | `MRMTransitionGroupPicker` on smoothed chromatograms | `pickXicPeaks` on the fragment-sum consensus, co-elution ranked, up to 5 peaks |
| features | OpenSWATH subscores (`MRMFeatureFinderScoring`, `DIAScoring`) | about 49 features including interference, matched filter, sibling and claim features |
| statistics | external (PyProphet LDA/XGBoost or Percolator) | built in: cross-fitted network with self-training, GBM rescoring, paired TDC |
| RT refinement | none in the tool | ridge RT correction from the run's own IDs, then a second pass |
| code dependence | the OpenSWATH classes | no OpenSWATH code at all (checked by `test/no_openswath.cmake`) |

## What could not be shown with real data

* **Full proteome.** The run used a 5,000-protein subset of the human FASTA to stay inside the memory limit, so the
  ID counts are about a third of a full human search.
* **Calibration anchors.** The calibration JSON stores the fitted models, not the individual anchors. The RT,
  m/z and 1/K0 scatter plots therefore show the final 1 % FDR IDs against the fitted models instead of the 924
  anchors themselves. The stage-1 map, the final map, the tolerances and the boundary curve are the real stored fits.
* **Internal peak picker states.** The smoothed consensus, valleys and the per-fragment correlations inside
  `pickXicPeaks` are not exported. The XICs in sections 5 and 6 are re-extracted from the raw data with the
  calibrated windows, in the same way the search builds them, and the peak positions and co-elution values come from
  OpenDIA's survey feature dump.
* **Scorer internals.** The network weights, the per-round seeds and the GBM trees are not exported. Section 7 shows
  the scorer's outputs (scores, q-values, network against final) and the counts from the log.
* **Prefilter cut.** The pooled statistic was re-computed in Python from the survey TSV; it matches the number of
  kept pairs in the log to within 1 %.
* **OpenSWATH.** OpenSWATH was not run on this data; the comparison is based on the code and its documented
  behaviour.
