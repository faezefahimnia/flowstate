# MACSPlex Exosome plugin

Analysis of the MACSPlex Exosome Kit (human; 37 marker capture beads and 2 isotype control beads) in FlowState,
following a fixed, versioned method (method specification v1.7, decisions D1 to D14). A Python reference implementation
of the same method (`macsplex_ref`, kept outside this repository) gives identical numbers on the same gates; the plugin
was checked against it (method v1.3) on synthetic files (tests/macsplex.test.ts, the same hand-computed values as the reference's
tests) and on real experiments (results not in this repository). The automatic layout (v1.4) and the donor table (v1.5) change
no earlier formula. **v1.6 changes one result:** normalized values are no longer computed from two tetraspanins when the
third has no value (D9); everything else in v1.6 is reading of names, checks and flags. v1.4 to v1.7 have not been checked
against the reference. **v1.7 changes no formula**, but plates whose names say no blank can now get one by position (step 1).

What was changed, checked and is still open: [docs/MACSPLEX_DEVELOPMENT_LOG.md](../../../docs/MACSPLEX_DEVELOPMENT_LOG.md).

## Steps

1. **Layout (D1).** Read from the names when the CytExpert `.xit` is opened (v1.4, `names.ts`); no selection by hand:
   - name of a well: its tube name in the `.xit` (linked by the FCS keyword `TBID`; by the file
     name only for files without one, because default names are the same on every plate), else the FCS tube
     name (`TBNM`), else the file name; a default name ("01-Well-A1") is passed over;
   - blank: "blank", "beads only", "MACSPlex buffer", "no EV", "without sample" or "Leerwert" in the name; "buffer" or
     "Puffer" only without a donor or other words ("D1 PBS buffer TSPN" is a sample, with a note);
   - staining: tetraspanins (TSPN, CD9/CD63/CD81), CD143 (ACE), Apotracker (Apo), duramycin (Dura; v1.7), annexin V, isotype,
     streptavidin (SA) when it stands alone (v1.7); dyes APC, AF647 (read in the APC channel; v1.7) and AF405; any other CD number or word that a blank and a sample share. A word that is the staining of another blank must
     be in the chosen blank too;
   - **each sample gets all blanks of the plate with the same staining**, wherever they are. None or several fitting: no
     blank, flag `no_blank` and a note, never a guess;
   - **no name says blank (v1.7):** the first well of each staining is taken as its beads-only well, but only if every
     name is known detection reagents and nothing else (no sample, donor or other word), and each staining is one
     unbroken run of 4 or more wells along a row or a column (1 blank and 3 replicates). This is an assumption about the
     plate, not something the file says: the note lists the wells, the plate gets the flag `blank_by_position`, and
     "unnamed blanks" turns it off. "Blank" in the names is safer;
   - blanks that name no staining: used for all when the plate has one staining, else paired by position with a note,
     and only if each blank group then serves one staining;
   - donor (v1.5): "Donor 1", "D1", "Spender 1", "HD1", "Healthy donor 1", "Patient 1", "Pat1", "Subject 1", "Proband 1",
     or your own labels ("HC, MI" for HC1, MI1), which go first. Lower-case "d7" can be a day and is not read (note). A written-out label goes before a short one ("donor 1 D7":
     donor 1). HD, patient and own labels (one alone only beside other donors) stay part of `condition`, so groups of donors are not pooled.
     "D4" in well D4 is a donor ("C1" in C1 a sample) when the other names do not carry their wells. Several donors in one name: none, with a
     note. A blank that names a donor is used only for that donor;
   - replicates: wells with the same staining, words and donor ("rep1", "rep2" ignored). Signs, decimals and letters of any
     alphabet count ("LPS+" is not "LPS-"), separators and the order of the stainings do not; a name used in several columns with 2 or more wells
     each is split by column. Names that differ in a bare last number stay apart, with a note.

   A layout CSV or a change in the table replaces it ("Read from the names" goes back). A sample whose blank names
   another staining is flagged `blank_staining`. `run` records the source of the layout and its notes. CSV
   columns: `well, role, sample_id, condition, dose, replicate_group, blank_group, planned_volume_uL, failed, donor`. Roles: sample, blank (beads + buffer + detection reagent), unstained,
   sa_control, isotype_only, empty. `failed`: yes, ja, 1, true,
   wahr, x; anything not understood is an error. Each sample is matched to its well by the FCS keyword `$SMNO`.
2. **Gates in checked steps (D2).** One gate set for the whole plate:
   1. template: the bead positions of a CytExpert experiment (gates imported from its .xit, or a template pasted as
      JSON);
   2. alignment: each bead's template polygon is moved, without changing its shape, onto its bead population in a
      reference well (default: the sample with the most events): in log10 space, the events inside the polygon
      enlarged 1.3 times around its area centroid, polygon centroid moved to their median, up to 5 times. A polygon
      with a vertex at or below 1 is not aligned (a note says so). Deterministic, so the
      Python reference reproduces it exactly. All gates are made in one undo step. Validation mode: the template
      polygons as they are. Gates are evaluated in linear space, exactly as the template;
   3. check: per bead, events and reporter median of the current gate against the template gate, in the reference
      well and over all wells; differences above a limit (default 10%, provisional), the single-bead gate is
      checked too (events in the reference well); a missing gate or a value that
      cannot be computed are flagged `gate_check` (and `gate_missing`); the template statistics are read once per
      well and cached;
   4. review well by well in the plugin's bead plot (click a well in the plate map); a shifted gate is dragged onto its
      bead or aligned again in the shown well. Both change the shared gate, so every well keeps the same gate (flag
      `gate_corrected`);
   5. confirmation; it holds for these gates, samples and compensation and the template in use: any later change,
      including a well's own gate, another template or another plate, removes it. An export without it is named DRAFT.
   A well with its own gate ("Adjust for this sample" in the app, against one gate set per plate) is flagged
   `own_gate` in the well and bead rows and in the plate map; "Use the plate gate again" removes it
   (`fs.clearSampleGate`).
3. **Reporter (D3).** Median of the reporter channel (default R660-APC-A) per bead population and well, from
   `fs.stat` (identical to the Statistics tables). A second reporter (v1.6) is analysed with the same gates and its own
   blanks for the Excel export; preset: the violet channel when a name says AF405, with the pulse parameter (area or
   height) of the first reporter when it was recorded. **Compensation:** the kit is measured without; compensated samples are
   reported and can be set to uncompensated.
4. **Background (D6, D8).** Model A: the median minus the mean of the medians of the well's blank group (same bead);
   blank wells marked failed are left out.
   Model B (D7, optional, off by default; for PS/PE probes): offsets from unstained wells, then minus the mean of the
   REA and mIgG1 control beads in the same well; failed unstained wells are left out of the offsets.
5. **Normalization (D9).** Model A divided by the mean model A of CD9, CD63 and CD81 in the same well; not computed
   when one of them has no value (in the sample or in the blanks) or the mean is not positive. A marker blocked by the
   MicroBeads used for the isolation can be taken out, for all wells and recorded in `run` (v1.6).
6. **Replicates (D10).** Mean, SD (n - 1), CV and n of model A per replicate group and bead; n is the number of values
   used; only failed wells (empty gate, `failed` in the layout) are left out.
   **Donors (v1.5):** per `condition`, `dose` and bead, first the mean of each donor's wells, then mean, SD (n - 1) and CV of
   these donor means, so that n is the number of donors and not of wells (sheet `donors`; flags `n_donors_lt_3`,
   `unequal_wells`, `several_blank_groups`). Conditions are compared by staining and words, not by spelling; without a
   condition the blank group tells the stainings apart. No test is computed.
7. **No detection call (D12).** Values are continuous; a value near 0 is not evidence that a marker is absent (the
   beads-only blank does not remove EVs binding non-specifically to capture beads).
8. **Flags (D4, D5, D11, D14), which never change or remove a value.** Bead: `empty_gate`, `very_low_events` (< 20),
   `low_events` (20 to 49), `below_background`, `missing_blank`, `norm_not_computed`, `norm_low_events`,
   `failed_well`. Well: `not_loaded`, `early_stop` (`$VOL` < 95% of the planned volume; `$VOL` in nL),
   `low_singles` (< 10,000), `low_assignment` (< 50% of single beads in a bead gate), `negative_isotype`. Replicate
   group: `n_lt_2`, `replicate_cv` (> 30%). Blank group: `blank_cv` (> 30%), `blank_n_lt_3`. Plate: `order_trend`
   (Spearman of single beads vs acquisition order from `$DATE` / `$BTIM` below -0.5, wells with the role "empty" left
   out; `$BTIM` fractions: `.cc` hundredths, `:tt` sixtieths), `gates_template`, `own_gate`. Well: also `no_volume`
   (no `$VOL`, so `early_stop` cannot be checked) and `own_gate`.
   v1.6: `norm_not_tspn` (normalized, but the staining is not the tetraspanin mix), `compensated`, `other_dye` (the name
   says another dye than the reporter); plate: `gates_not_confirmed`, `gates_outdated` (another template opened since),
   `reference_missing`, `gate_corrected`, `layout_other_samples`.
   v1.7, plate: `blank_by_position`; `blank_check` (90th percentile over the bead medians of a well: a blank more than 2 times
   brighter than a sample of its staining in either reporter, or, for blanks by position, no staining with samples more than
   2 times brighter than the blank; limit provisional). The limits are
   adjustable; those marked provisional in the specification are not yet validated.
9. **Export.** `donors`, `summary`, `beads`, `wells`, `blanks`, `gates`, `run` as CSV or one Excel workbook (all tables per reporter, and `gate_points`: the
   vertices of every gate); values unrounded.

## Why `fs.events` is used

- **Confidence interval of each median (D13):** a distribution-free 95% CI from order statistics (ranks from the
  binomial distribution with p = 0.5, summed in log space), which needs the event values. Deterministic, so the plugin
  and the Python reference agree exactly. No CI below 6 events.
- **Gate check (D2 step 3):** the template polygon's events and median are computed from the single-bead events
  (point in polygon in raw linear space), without adding the template gates as populations.

Medians themselves always come from `fs.stat`.

## Why `fs.autoGate` is not used

MACSPlex bead populations are small (often 20 to 200 events per bead and well) and lie close together. On real plates,
`fs.autoGate` around the template positions merged neighbouring beads (also with `tightness: 'tight'`); the comparison
was sent to the maintainer separately. The alignment above keeps the template's shapes, only moves them, and is
reproducible outside FlowState.

## Known limits

- The alignment corrects shifts up to about a third of a gate's width; a larger shift is corrected by dragging the gate.
- The plugin's gates carry linear scales (strict), so they do not depend on the axis scales. A gate edited in
  FlowState's own gating view may get the view's scales; the gate check shows such a change (`gate_corrected`).
- The .xit and the layout are opened with a plain file input in the plugin's page (the plugin API has no file dialog
  yet; API request `fs.openFile`). The .xit is read with `src/core/cytexpert.ts` (the CytExpert .xit import).

- A template from gates already in FlowState needs linear axes: straight edges drawn on log axes hold other events in raw
  values, so such gates are refused. Gate positions of single tubes in the .xit are not used (one gate set per plate; note).
- Changing v1.5 or older analyses: confirm the gates again (the confirmation now covers samples and compensation).

## References

- Wiklander OPB et al. Systematic methodological evaluation of a multiplex bead-based flow cytometry assay for
  detection of extracellular vesicle surface signatures. Front Immunol 2018;9:1326. doi:10.3389/fimmu.2018.01326
- Koliha N et al. A novel multiplex bead-based platform highlights the diversity of extracellular vesicles.
  J Extracell Vesicles 2016;5:29975. doi:10.3402/jev.v5.29975
- MACSPlex Exosome Kit, human: Miltenyi Biotec product documentation.
