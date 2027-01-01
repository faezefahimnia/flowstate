# MACSPlex EV Kit IO, human: fixed analysis protocol for the FlowState plugin

- Protocol version: 1.2 (draft; items marked **[SET]** must be filled in by the lab before first use)
- Kit: MACSPlex EV Kit IO, human, order no. 130-122-209 (24 tests) or 130-108-813 (96 tests); 37 marker beads, 2 isotype
  control beads. 130-108-813 was formerly sold as "MACSPlex Exosome Kit, human", the name used by the plugin.
- Software: FlowState, plugin method v2.1 (plugin 0.9.1) or later; record the commit you use. Protocol v1.0 was written for method v1.3 (commit `5e8594e`)
- Scope: raw FCS files to exported tables. Bench steps are listed only where they decide whether the analysis is valid.

Evidence grades used below:

- **M**: manufacturer instruction [1, 2]
- **P**: peer-reviewed MACSPlex method paper [3 to 7] or consensus guideline [8 to 10]
- **A**: analogy from another assay, or general statistics
- **L**: lab or plugin choice without a published basis found; must be validated by the lab

## 1. What "deterministic" covers, and what it does not

- Covered: the same FCS files, template, layout, reference well, limits and software commit give the same numbers.
- Not covered: whether the numbers are correct, or whether a repeat experiment agrees. That depends on EV isolation, input,
  kit lot, instrument settings and bead counts. EV profiles measured with a MACSPlex kit clustered by laboratory, tube type
  and isolation method [6].
- The assay is semi-quantitative [3, 5]. A value near 0 does not prove that a marker is absent.

## 2. Freeze before opening any data

Write these down, with a date, before looking at results.

| Item | Rule | Grade |
| --- | --- | --- |
| Primary markers | **[SET]** list; all others exploratory | A |
| Biological replicate | Independent donor, culture or animal; wells of one EV preparation are technical replicates | A [12] |
| Blank | Buffer + capture beads + detection reagent, processed like the samples; if EVs are in medium or another matrix, use the matched EV-free matrix | M, P [1, 3, 4] |
| Blanks per plate | At least 3 (plugin flags fewer). One blank meets the manual; 3 is a **labelled addition**, because SD cannot be estimated from one well | L |
| Input | Same EV amount in every compared well. Manual: 4 to 20 µg EV protein in 120 µL [1]; literature: 1e8 to 1e9 particles by NTA for culture-derived EVs [3]. Titrate each new sample type | M, P |
| Tetraspanin normalization | Yes or no, decided now (step 9) | M (optional) |
| Reference well | **[SET]** one fixed rule. Plugin default (method v2.1): the not failed sample or blank well whose smallest bead population has the most events (tie: most single beads, then well order); record any other choice | L |
| Limits | The table in step 10, unchanged after unblinding | L |
| Exclusion | Only by the criteria in step 10; every exclusion reported with its criterion | A |

## 3. Acquisition requirements

If any item fails, the plate cannot be repaired by analysis.

1. 488 nm and 640 nm excitation; FITC, PE and APC channels [1]. On instruments that excite PE with a green or yellow laser
   the bead map looks different and filters must be chosen accordingly [3].
2. MACSPlex Setup Beads: all 39 bead populations visible in FITC vs PE; settings saved and **not changed during the
   measurement** (M [2]).
3. **All compensation set to zero** (M [2]).
4. Vortex beads before acquisition; they settle (M [1]).
5. Same assay format for all compared samples: 1 h or overnight capture, tube or filter plate, not mixed (P [3]).
6. Bead number. MACSPlex paper: about 7,000 to 12,000 single beads per well [3], i.e. 180 to 308 per bead on average (÷ 39).
   Target here: at least 10,000 singles and at least 50 events per bead (L). Reason, calculated below:

| Events in a bead gate | Ranks of the 95% CI of the median | Percentiles covered |
| --- | --- | --- |
| 10 | 2 to 9 | 20 to 90 |
| 20 | 6 to 15 | 30 to 75 |
| 50 | 18 to 33 | 36 to 66 |
| 100 | 40 to 61 | 40 to 61 |
| 200 | 86 to 115 | 43 to 58 |

(Exact binomial, p = 0.5, the same definition as the plugin.)

## 4. Analysis, step by step

### Step 1. Archive the raw data

- Copy the FCS files, the CytExpert `.xit` (or template JSON) and the layout CSV into one read-only folder.
- Record checksums; the plugin does not:

```bash
find . -type f ! -name MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum > MANIFEST.sha256
```

- Record: kit order and lot number, instrument and serial number, software version, settings file, operator, date.

### Step 2. Load and check

1. New, empty workspace. Load one plate only.
2. Number of files = number of wells acquired.
3. Check that `$SMNO` (well) is present for each file.
4. **Compensation view: every sample must read "Uncompensated".** FlowState applies a matrix stored in the FCS file
   automatically; the plugin shows it and offers "Use uncompensated values". Do this before creating gates.

### Step 3. Template and reporter (plugin section 1)

1. Open the locked CytExpert `.xit`. One template per instrument and kit lot; file name includes a version.
2. All 39 beads must be listed.
3. Reporter: the APC area channel (plugin default `R660-APC-A`). With a second dye, check the preset second reporter; use the
   same pulse parameter (area or height) on every plate.

### Step 4. Layout (plugin section 2)

1. Name the wells in CytExpert so that role, staining and donor can be read, e.g. "Blank TSPN", "D1 TSPN" (rules: plugin README).
   Codes only, no patient names. The layout is read when the `.xit` is opened; a CSV can replace it.
2. Read every note and check the table against the bench sheet: number of blank groups, replicate groups and donors.
3. `replicate_group` = **technical replicates of one biological sample only**. Never put different donors or cultures in one
   group.
4. `blank_group` = blanks of the same plate, kit lot, matrix and incubation.

### Step 5. Gates (plugin section 3)

1. Mode "Align the template to the beads of the reference well".
2. Take the reference well by the rule of section 2, then "Create gates". Read the warnings and the alignment notes; look at every
   bead named in them.
3. Hierarchy: single beads (FSC vs SSC), then 39 bead gates (FITC vs PE) (M [2]).
4. Look at every well, blanks included. Each gate must contain one population and no part of its neighbour. Look closely at
   sparse beads beside a large population: automatic alignment can miss this without a flag.
5. If a gate has shifted: first "Align selected bead in this well"; drag by hand only if that fails. Either changes the gate for
   the whole plate ("Align" is refused if the gate would come too close to another one). Judge position in FITC vs PE only, **without looking at APC values**.
6. No well-specific gates. If one well cannot be gated with the plate gates, repeat it or mark it failed.
7. Open "Check against the template" and give a written reason for each `gate_check`.
8. Work through the review list (`bead_map`, `bead_map_na`, `template_map`, `reference_map`, `reference_failed`): mark a well failed, or accept it
   with a written reason. Accept only after looking at the well; a well whose beads sit elsewhere is repeated or marked failed.
9. "Confirm gate set". An export without it is named DRAFT and must not be used.

### Step 6. Signal

- Median APC of each bead gate, per well (M [2]; P [3, 4]). Not the mean.
- Percentage of positive beads is not a valid readout for this assay (P [8]).

### Step 7. Background subtraction

For well w and bead b:

```text
model_A(w,b) = median_APC(w,b) - mean over blanks k of median_APC(k,b)
```

- Subtracting the buffer-only control per bead is the manufacturer's rule (M [1]) and that of the original papers (P [3, 4]).
  Averaging several blanks is the plugin's extension for replicate blanks.
- Worked example: sample 1100; blanks 90, 100, 140; blank mean = 330 / 3 = 110; model_A = 1100 - 110 = 990.
- **Published disagreement:** Welsh et al. (MPAPASS) advise against subtraction because it creates negative values that cannot be
  shown on a log scale, and use sample/blank fold change [5]. Default here: subtraction (manual). Sensitivity analysis:
  `log2(median_sample / blank_mean)`, calculated outside the plugin from the `median` and `blank_mean` columns of `beads`. A
  conclusion that holds with only one of the two is reported as method-dependent.

### Step 8. Negative and near-zero values

- Negative model_A: report as "not detected" (M [1]). Keep the number in the exported table; do not set it to 0 before statistics.
  (Another group did set negatives to zero [6].)
- There is no validated positivity cut-off for this kit in the sources read. MFI = 1 in Wiklander et al. is a display line, not a
  threshold [3].
- If a detection limit is needed, establish it per bead from blanks: LoB = mean(blank) + 1.645 x SD(blank) [11]. Korchak et al. used
  10 buffer samples [7]. Do not calculate it from 3 blanks: the 95% CI of an SD from n = 3 runs from 0.52 to 6.3 times the
  estimate (n = 10: 0.69 to 1.83 times; normal data).
- Isotype beads: compare REA and mIgG1 with the blank in every sample. Raised values suggest non-specific EV binding; dilute or
  re-isolate (M [1]). Do not subtract them as well (model B stays off for the standard APC kit).

### Step 9. Normalisation

**Default (plugin "Normalise to: control well").** Per staining, detector and bead, each technical replicate against the
beads-only well(s) of the same staining (L, the laboratory's established calculation):

```text
net_i = median_i - blank           (several blank wells: their mean)
S/B   = mean(median_i) / max(blank, 500)
fold_i = median_i / max(blank, 500)
detected = n >= 2, all net_i > 0, S/B >= 2
```

Floor 500 and threshold 2 are conventions, not validated limits of detection; state them with the results. Values from
few events are kept and flagged. Check in the plate layout card that the beads-only wells are the right ones
("Beads-only (blank) wells").

**Isotype wells (optional, "Normalise to: isotype wells").** Wells with the sample, stained with an isotype antibody
instead of the detection antibody, replace the blank as the control: net = replicate - isotype, S/B = mean /
max(isotype, 500); the blank is not subtracted first. Match the isotype to the detection antibody in host, subclass,
dye and concentration (bench decision, record it). Check the pairing in the layout table (`isotype_group`) and read only
the detector on which the isotype antibody is measured.

**Tetraspanin normalisation (optional, off by default):**

```text
normalized(w,b) = model_A(w,b) / mean(model_A(w,CD9), model_A(w,CD63), model_A(w,CD81))
```

Optional in the manual [1]. Use it only if **all** of these hold:

- [ ] decided in section 2
- [ ] no isolation or enrichment with CD9, CD63 or CD81 MicroBeads; a blocked marker cannot be used (M [1]): take it out
      under "Normalize to" for all plates, or do not normalize
- [ ] CD9, CD63 and CD81 all have events in the sample **and in at least one valid blank** (else no normalized value)
- [ ] all three model_A values are positive and finite
- [ ] tetraspanin levels do not themselves differ between the compared groups

Limitations:

- Total EV load is removed, so normalized values cannot show a difference in EV amount.
- Tetraspanins are not constant: NK-cell EVs lacked CD9 and platelet EVs lacked CD81 [4].
- Always report model_A next to the normalized value.

### Step 10. QC decisions

The plugin flags; it never removes data. Fixed actions:

| Flag | Limit | Action | Grade |
| --- | --- | --- | --- |
| `very_low_events`, `empty_gate` | < 20 | Bead value not interpreted in that well; re-acquire if volume remains | A: a published Luminex tool fails wells < 20 beads and cites >= 35 as the vendor's advice [13] |
| `low_events` | 20 to 49 | Keep; show the CI | L |
| `low_singles` | < 10,000 | Keep if every bead has >= 50 events | L; paper: 7,000 to 12,000 [3] |
| `low_assignment` | < 50% of singles in a bead gate | Review the gates; if they are correct, repeat the well | L |
| `early_stop`, `no_volume` | < 95% of planned volume | Record; judge by event counts | L |
| `blank_cv` | > 30% | Inspect all blanks; exclude one only for a documented technical failure, never for its value alone | L |
| `blank_n_lt_3` | < 3 | Report; no LoB statement | L |
| `replicate_cv` | > 30% | Report. CV is unstable when the mean is near 0; use SD there | L |
| `negative_isotype` | model_A < 0 | Inspect blank and gates | L |
| `bead_map`, `bead_map_na` | own shift > 0.10 decades with 1.3 times more events, or < 30% of singles in gates; < 500 singles | Review list: repeat, fail, or accept with a reason | L, provisional |
| `template_map`, `reference_map` | names against the datasheet order; doubtful alignment, or two gate centres closer than half their template distance | Correct the template or reference; else accept with a reason | M [2] for the order; L |
| `reference_failed` | the reference well of the gates is marked failed | Choose another reference well and re-create the gates | L |
| `blank_bead_map`, `unstained_bead_map` | the row uses a blank or unstained well that does not fit the bead map | Decide on that well; report | L |
| `limits_changed` | a limit differs from the default | Justify against the plan; listed in `run` | L |
| `outside_singles` | share outside the single-bead gate > 0.20 above the blank (samples) | Compare FSC/SSC with the blank; report; no value is changed | L, provisional |
| `tspn_check` | highest tetraspanin < 0.10 x highest marker | Check bead names and kit; not proof of an error | L, provisional |
| `other_dye` | the name states dyes and nothing in it can be read in this reporter (TSPN, CD143: APC unless stated; a dye not in the name counts as possibly readable, with a note) | Use the rows of the detector that reads the stain | L |
| `order_trend` | rho < -0.5 | Check for bead settling; randomize sample order next time | L |
| `own_gate` | any | Not allowed; use the plate gate again | L |

- High EV input can cross-link beads and deplete the singles of strongly expressed markers (M [1]). A low count for only CD9, CD63 or
  CD81 beads in a concentrated sample suggests this; dilute and repeat.
- A failed well gets `failed` = yes in the layout, with the reason in the notebook. The number of excluded wells is reported.

### Step 11. Export and archive

1. "Excel (all tables)": `normalized`, `net`, `SB`, `log2SB`, then `summary`, `beads`, `wells`, `blanks`, `gates`, `run`.
2. "Save with data" (.zip: gates and FCS files). The `gates` sheet does not contain the gate coordinates.
3. In `run`: `gates_confirmed` is not empty, `reference_well` is the pre-specified one, `method_version` and limits are as planned (`limits_changed` lists differences from the defaults).
4. Record the FlowState commit and "all samples uncompensated: yes" by hand.
5. Add the exports to the manifest. Never edit an exported file; corrections get a new version.

### Step 12. Statistics

- Unit of analysis: biological replicate. First average technical replicates, then test. Treating wells as n is pseudoreplication [12].
- Two groups measured in matched batches: paired t-test on the per-replicate values; unmatched: Welch t-test. More groups, several plates
  or lots: linear mixed model with batch as random effect. Check residuals. Rank tests cannot rescue very small n: with n = 3 per group
  the smallest two-sided Mann-Whitney p is 0.10.
- Multiple comparisons: 37 markers tested at 0.05 give 37 x 0.05 = 1.85 false positives on average if nothing differs. Holm for the
  primary markers, Benjamini-Hochberg FDR for the exploratory ones. State which.
- Do not compare the MFI of different markers as if it were abundance; capture antibodies differ in affinity.
- Do not merge plates from different lots or instruments on raw MFI. MISEV2023 recommends reporting calibrated units (MESF) from
  singlet-gated beads [8]; APC MESF beads are needed for this.
- A high correlation between two profiles (e.g. Spearman >= 0.9, used in [7]) shows a similar rank order, not agreement. Use Bland-Altman
  differences or CV per marker.

## 5. Acceptance test of this workflow (once per version, then after any change)

1. **Repeatability of analysis:** a second person starts from the archived folder. `beads`, `summary` and `blanks` must be identical.
2. **Correctness:** calculate steps 6 to 9 by hand for 3 wells and all 39 beads, from medians in a second program with the same gates.
   Medians of small, even-numbered gates can differ if a program uses another median convention.
3. **Reference-well sensitivity:** repeat with two other reference wells. Report the largest relative change per bead. Acceptance limit **[SET]**.
4. **Gating variability:** two operators gate the same plate independently, blinded to group; report CV per bead.
5. **Assay precision:** one EV pool, at least 3 technical replicates on at least 3 days, one lot. Use the resulting CV per bead to
   replace the provisional 30% limits. CLSI H62 [10] is the standard to follow for formal validation.
6. **Linearity:** at least 4 input levels. Work only in the range where model_A rises with input; saturation was reported [6].
7. **Trending:** run the same reference EV sample on each plate and plot it over time (Levey-Jennings).

## 6. Plugin gaps found in method v1.3 (commit `5e8594e`), and their state in v1.6

| No. | Gap in v1.3 | v1.6 |
| --- | --- | --- |
| G1 | A spillover matrix in the FCS file is applied without a warning (synthetic test, 5% PE into APC: CD9 median 1100 became 1050) | Fixed: warning, flag `compensated`, matrix in the run record, button for uncompensated values |
| G2 | Without blank events for one tetraspanin, normalization silently used the other two (synthetic test: CD9 0.50 became 0.67) | Fixed: no normalized value, flag `norm_not_computed`. **Recalculate normalized values exported with v1.5 or older if a tetraspanin has `missing_blank`** |
| G3 | No setting to leave out a tetraspanin blocked by MicroBeads | Fixed: "Normalize to" |
| G4 | Export with unconfirmed gates; no checksums, compensation state or gate coordinates | Fixed except checksums: file named DRAFT, flag `gates_not_confirmed`, sheet `gate_points`. Checksums: step 1 |
| G5 | Technical and biological replicates not separated | Fixed: donors, sheet `donors` (n = donors) |

- v1.4 to v1.6 were tested on synthetic files only. v1.7 was also run with the experiment file and the exported statistics of one
  real plate (names, gates, blank subtraction); gating of real events is still untested. None of them was compared with the Python reference.
- v1.7: name the beads-only wells ("Blank TSPN"). Without such names the first well of each staining is assumed to be the blank
  (flag `blank_by_position`); compare with the bench sheet.
- For v1.3:
- Checks that passed: 25 of 25 plugin tests; type check; identical results on repeated runs and with reversed file order.
- Not tested: real plates. A different reference well also gave identical results, but the synthetic wells had identical bead positions, so
  this says nothing about real plates (acceptance test 3).

## 7. Minimum reporting for a manuscript

From MISEV2023 [8], MIFlowCyt [9] and MIFlowCyt-EV [9b]:

- [ ] EV source, isolation, input (particles and protein) per well, storage
- [ ] kit catalogue **and lot** number, incubation times, wash method, plate or tube
- [ ] instrument, lasers, filters, settings, compensation = none
- [ ] gating figure: singles, bead map, one APC histogram
- [ ] beads per population (minimum and median)
- [ ] blanks: type, n, values; isotype beads shown
- [ ] formula for subtraction and normalization; un-normalized data in the supplement
- [ ] n biological and n technical, test, correction, exclusions with criterion
- [ ] software commit, method version, template; FCS files deposited (e.g. FlowRepository)
- [ ] key markers confirmed by an independent method (western blot, single-EV flow cytometry or MS)

## 8. References, ranked by authority for this question

**Primary: defines how this kit is analysed**

1. Miltenyi Biotec. MACSPlex EV Kit IO, human: data sheet 140-004-948.08, section 4.
   [PDF](https://static.miltenyibiotec.com/asset/150655405641/document_b3jmjle3tl1djc3vugkltofr64?content-disposition=inline). Use the version
   supplied with your lot.
2. Miltenyi Biotec. Data acquisition and analysis of the MACSPlex Exosome Kit with the MACSQuant Analyzer 10 or other instruments,
   130-131-544.03 (2022).
   [PDF](https://static.miltenyibiotec.com/asset/150655405641/document_fj2qrer5np5kv2ub1b4lmq2v67/Data_aquisition_analysis_MACSPlex_Exosome_Kit_appnote).
   The data sheet refers to a newer "EV Kit" version, which was not found.

**Peer-reviewed method papers on MACSPlex EV kits**

3. Wiklander OPB et al. Front Immunol 2018;9:1326. PMID 29951064.
   [doi:10.3389/fimmu.2018.01326](https://doi.org/10.3389/fimmu.2018.01326). Best single paper to follow.
4. Koliha N et al. J Extracell Vesicles 2016;5:29975. PMID 26901056. [doi:10.3402/jev.v5.29975](https://doi.org/10.3402/jev.v5.29975)
5. Welsh JA et al. (MPAPASS). Cell Rep Methods 2022;2:100136. PMID 35474866.
   [doi:10.1016/j.crmeth.2021.100136](https://doi.org/10.1016/j.crmeth.2021.100136). Argues against subtraction.
6. Evaluation of the MACSPlex EV Kit Neuro. Cell Commun Signal 2023. PMID 37803478.
   [doi:10.1186/s12964-023-01308-9](https://doi.org/10.1186/s12964-023-01308-9)
7. Korchak JA et al. Transfusion 2023;63:279-287. PMID 36329638. [doi:10.1111/trf.17156](https://doi.org/10.1111/trf.17156). Abstract only read.

**Consensus standards**

8. Welsh JA et al. MISEV2023, section 6.1.1. J Extracell Vesicles 2024;13:e12404. PMID 38326288.
   [doi:10.1002/jev2.12404](https://doi.org/10.1002/jev2.12404)
9. Lee JA et al. MIFlowCyt. Cytometry A 2008;73:926-930. PMID 18752282. [doi:10.1002/cyto.a.20623](https://doi.org/10.1002/cyto.a.20623).
   9b. Welsh JA et al. MIFlowCyt-EV. J Extracell Vesicles 2020;9:1713526. PMID 32128070.
   [doi:10.1080/20013078.2020.1713526](https://doi.org/10.1080/20013078.2020.1713526)
10. CLSI H62, Validation of Assays Performed by Flow Cytometry, 1st ed., 2021. Text not read. Open context: Monaghan SA et al. Cytometry B
    2025;108:252-266. PMID 39165120. [doi:10.1002/cyto.b.22202](https://doi.org/10.1002/cyto.b.22202) (abstract only read)

**Statistics and bead-count analogy**

11. Armbruster DA, Pry T. Clin Biochem Rev 2008;29 Suppl 1:S49-52. PMID 18852857 (PMC2556583; no DOI in PubMed).
12. Lazic SE. BMC Neurosci 2010;11:5. PMID 20074371. [doi:10.1186/1471-2202-11-5](https://doi.org/10.1186/1471-2202-11-5)
13. shinyMBA. Sci Rep 2024;14:7442. PMID 38548772. [doi:10.1038/s41598-024-57652-4](https://doi.org/10.1038/s41598-024-57652-4). Luminex, not
    MACSPlex.

**Books (background; none found gives MACSPlex analysis steps)**

- Cossarizza A et al. Guidelines for the use of flow cytometry and cell sorting in immunological studies, 3rd ed. Eur J Immunol
  2021;51:2708-3145. PMID 34910301. [doi:10.1002/eji.202170126](https://doi.org/10.1002/eji.202170126). Not read in full.
- Shapiro HM. Practical Flow Cytometry, 4th ed. Wiley-Liss 2003. ISBN 978-0-471-41125-3. Not read.
- Salvi S et al. Urinary exosomes in prostate cancer. Methods Mol Biol 2021;2292:115-120. PMID 33651356.
  [doi:10.1007/978-1-0716-1354-2_10](https://doi.org/10.1007/978-1-0716-1354-2_10). The only book chapter found that uses this kit; full text not read.
- Morales-Kastresana A, Jones JC. Flow cytometric analysis of extracellular vesicles. Methods Mol Biol 2017;1545:215-225. PMID 27943218.
  [doi:10.1007/978-1-4939-6728-5_16](https://doi.org/10.1007/978-1-4939-6728-5_16)

Article metadata from PubMed.
