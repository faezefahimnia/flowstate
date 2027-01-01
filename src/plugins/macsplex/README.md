# MACSPlex Exosome plugin

Analysis of the MACSPlex Exosome Kit (human; 37 marker capture beads and 2 isotype control beads) in FlowState,
following a fixed, versioned method (method specification v2.1, decisions D1 to D14). A Python reference implementation
of the same method (`macsplex_ref`, kept outside this repository) gives identical numbers on the same gates; the plugin
was checked against it (method v1.3) on synthetic files (tests/macsplex.test.ts, the same hand-computed values as the reference's
tests) and on real experiments (results not in this repository). The automatic layout (v1.4) and the donor table (v1.5) change
no earlier formula. **v1.6 changes one result:** normalized values are no longer computed from two tetraspanins when the
third has no value (D9); everything else in v1.6 is reading of names, checks and flags. v1.4 to v1.7 have not been checked
against the reference. **v1.7 changes no formula**, but plates whose names say no blank can now get one by position (step 1).
**v1.8 changes the gates made by alignment** (the whole bead map is shifted first, step 2) and the default reference
well, and adds checks of the bead map, of events outside the single-bead gate and of the bead names, with a review list
that has to be decided before the gates can be confirmed. Medians, blank subtraction and normalization are calculated as
before on the same gates. **v1.9 changes no value:** doubts about a gate or a well are carried into every table that uses
it, a failed reference well and changed limits are shown, the margin of the common shift is exported, and warnings about
a bead stay after its gate was dragged. An analysis saved with v1.8 opens; it can ask for a new decision.
**v2.0 (plugin 0.9.0)** adds the normalisation of every replicate to a control (the beads-only well, default, or
isotype control wells), a choice of the beads-only wells by position, and turns the tetraspanin normalisation off.
Medians, events, gates and blank subtraction are unchanged. An analysis saved before v2.0 opens as "control well",
also when its three tetraspanins were ticked (that was only the old default); tetraspanins stay selectable.
**v2.1 (plugin 0.9.1)** changes the default reference well (the sample or blank well whose smallest bead population has
the most events, step 2) and corrects the warning `other_dye` for co-stainings read in two detectors. A saved analysis
keeps its reference well and gates; on the same gates no value changes. A newly made gate set can differ, and with it
medians and everything calculated from them, most for beads with few events.

What was changed, checked and is still open: [docs/MACSPLEX_DEVELOPMENT_LOG.md](../../../docs/MACSPLEX_DEVELOPMENT_LOG.md).

## Steps

1. **Layout (D1).** Read from the names when the CytExpert `.xit` is opened (v1.4, `names.ts`); no selection by hand:
   - name of a well: its tube name in the `.xit` (linked by the FCS keyword `TBID`; by the file
     name only for files without one, because default names are the same on every plate), else the FCS tube
     name (`TBNM`), else the file name; a default name ("01-Well-A1") is passed over;
   - blank: "blank", "beads only", "MACSPlex buffer", "no EV", "without sample" or "Leerwert" in the name; "buffer" or
     "Puffer" only without a donor or other words ("D1 PBS buffer TSPN" is a sample, with a note);
   - staining: tetraspanins (TSPN, CD9/CD63/CD81), CD143 (ACE), Apotracker (Apo, Apotra), duramycin (Dura; v1.7), annexin V, isotype,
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

   - **beads-only (blank) wells by position (v2.0):** "Beads-only (blank) wells" in the plate layout card: from the
     layout (default, the rules above), the first or the last well of each staining, one plate column, or one plate row.
     It works on any names and on a CSV. The chosen wells become blanks; every sample gets the blank of its own staining
     or run: first / last: wells with the same name and donor, in unbroken runs along a row or a column; column / row:
     the blank with the sample's name, else the one in its own row (blank column) or column (blank row), unless the
     names say another staining. No neighbour with the same name, a block of one name, or several fitting blanks: no
     blank and a note, never a guess. The notes list which wells became blanks for which samples; replicate groups are
     the wells that share name and blank. The choice is saved, undoable and exported (`blank_choice`, `blank_wells`).
     Editing the layout table keeps the chosen blanks in the table and sets the choice back to "from the layout".
   - **no blank:** a warning says which samples lack one and where to set it. If the plate has the shape of the
     first-well rule but a name has an unknown word, the word is named; nothing is applied. The replicate table then
     shows n = measured wells with the flag `no_blank`; the calculated columns stay empty.

   A layout CSV or a change in the table replaces it ("Read from the names" goes back). A sample whose blank names
   another staining is flagged `blank_staining`. `run` records the source of the layout and its notes. CSV
   columns: `well, role, sample_id, condition, dose, replicate_group, blank_group, planned_volume_uL, failed, donor`. Roles: sample, blank (beads + buffer + detection reagent), unstained,
   sa_control, isotype_only, empty. `failed`: yes, ja, 1, true,
   wahr, x; anything not understood is an error. Each sample is matched to its well by the FCS keyword `$SMNO`.
2. **Gates in checked steps (D2).** One gate set for the whole plate:
   1. template: the bead positions of a CytExpert experiment (gates imported from its .xit, or a template pasted as
      JSON);
   2. alignment (v1.8) in a reference well. First the whole map: one common shift of all bead gates
      (`beadmap.ts`; +-0.30 decades in FITC and PE, steps of 0.01, the position that holds the most single beads; ties:
      the smallest shift). Then all beads move **together** (k-medians: Lloyd's algorithm, Lloyd SP 1982, IEEE Trans Inf
      Theory 28:129-137, doi:10.1109/TIT.1982.1056489, with medians instead of means). In each round every event belongs
      to the nearest bead centre (log10 space), and every centre moves at the same time to the median of its events,
      until no centre moves more than 0.002 decades or for 20 rounds; shapes do not change. Our choices, not part of the
      algorithm: the start (the template after the common shift), the distance limit (an event counts only inside that
      bead's polygon enlarged 1.3 times around its centre), the median, and that a bead which would move more than half
      the way to its nearest neighbour goes back to the common shift and stays. A bead with fewer than 3 events does not
      move; a bead that ends with fewer than `veryLowEvents` events of its own keeps the common shift (the median of so few
      events is not safe), and the others move again with it held there. The result does not depend on the order of the
      gates. A polygon with a vertex at or below 1 is not aligned
      (a note says so). Notes stay visible in the gating card and in `run` (`align_notes`), the shift in `map_shift`.
      Deterministic; all gates are made in one undo step. (The Python reference does not yet have this step.)
      The warning `reference_map` is raised
      when there are no events, the common shift is at the border of the search range, the aligned gates are not in the
      datasheet order, they hold less than `minCaptured` of the reference well's single beads, or two gate centres are
      closer than half their template distance (both beads are named; this part is also checked after a gate was dragged
      by hand and goes away when the gates are corrected). `reference_map` is also raised **per bead**, named in the
      review list, each needing a correction or a reason: a single-bead event of the reference well lies in this gate and
      another one (with the number; checked on the current gates, also in validation mode); the bead had fewer than
      `veryLowEvents` events of its own; or it was stopped by the half-way limit. The last two stay when the gate
      is changed by hand, worded as corrected by hand (v1.9): a person accepts the edited gate with a reason (any later
      change of the gates removes the acceptance) or re-creates the gates. The bead of such a note, and both beads of a
      too close pair, carry the flag `reference_map` in their bead row of every well and in their replicate, donor, blank
      and gate-check rows; accepting does not remove it. These checks do not find every wrong gate. "Align selected bead in this well" moves one gate alone (median
      of the events in its enlarged polygon, up to 5 times) and is refused when the result would come that close to
      another gate. Validation mode: the
      template polygons as they are. Gates are evaluated in linear space, exactly as the template.
      - **Default reference well (v2.1):** among loaded, not failed wells with the role `sample` or `blank`, the one
        whose smallest bead population has the most events. Populations are counted before any gate exists: the single
        beads of the well (template rectangle), the template's bead polygons all moved by the well's one best common
        shift, and the fewest events found in one of them. Ties: most single beads, then well order. The reference well
        only places the bead gates in FITC and PE, so a beads-only well serves as well as a sample. Other roles are never
        the default; without a layout or such a well there is none. A hand choice of another role is flagged
        `reference_not_sample` (the name is kept from earlier versions; it now means neither sample nor blank). The first
        calculation for a plate takes a few seconds, then it is kept. With a blank as the reference, the reporter medians of
        the reference well in the gate check (step 3) are near background, so more rows can carry `gate_check`.
      - **Names against the datasheet:** each bead has a two-digit code (tens = FITC level, units = PE level); the gate
        centres must be in that order. `template_map` when not, or when a name is not a kit bead and cannot be placed.
        A kit bead without a gate is not a violation of the order.
   3. check: per bead, events and reporter median of the current gate against the template gate, in the reference
      well and over all wells; differences above a limit (default 10%, provisional), the single-bead gate is
      checked too (events in the reference well); a missing gate or a value that
      cannot be computed are flagged `gate_check` (and `gate_missing`); the template statistics are read once per
      well and cached;
   4. review well by well in the plugin's bead plot (click a well in the plate map); a shifted gate is dragged onto its
      bead or aligned again in the shown well. Both change the shared gate, so every well keeps the same gate (flag
      `gate_corrected`);
   5. **bead map per well (v1.8):** every loaded well is checked with the gates valid for it. Columns `captured`
      (share of the single beads inside the bead gates), `map_dx`, `map_dy` (the well's own best common shift,
      decades). `bead_map`: its own shift is larger than `mapOffset` and holds at least `mapGain` times more events, or
      the gates hold less than `minCaptured`. `bead_map_na`: fewer than `minEvents` single beads (or none near any
      gate); this is never a pass. `bead_map` is the check for a wrong gate position; `low_assignment` (0.50) only
      says how large the share of beads in gates is, which also falls with debris or swarm, so a well can have one flag
      without the other. The check reads each well's events once and keeps the result until its gates change;
   6. **review:** doubtful wells are listed first, with `template_map` and `reference_map`. The gate set cannot be
      confirmed while a loaded, not failed well has `bead_map` or `bead_map_na`, or the plate has `template_map`,
      `reference_map` or `reference_failed` (v1.9: the reference well of the gates is marked failed; choose another and
      re-create the gates), unless the well is marked failed or accepted with a typed reason. An accepted reason is stored with
      its date, holds only for the gates it was given for, and is exported in `run` (`accepted`). The flag stays.
      A well that does not fit and is not marked failed stays in the means, values and n unchanged; its bead rows and the
      replicate, donor and blank rows that use it carry `bead_map` or `bead_map_na` (v1.9). Rows that subtract a blank
      mean containing such a well carry `blank_bead_map`, and with model B, rows using offsets from such an unstained
      well carry `unstained_bead_map`;
   7. confirmation; it holds for these gates, samples and compensation and the template in use: any later change,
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
5. **Normalisation (D9, v2.0).** "Normalise to": **control well** (default), **isotype wells**, tetraspanins, or none.
   **Control well** (`control.ts`; the beads-only blank of the same staining, detector and bead; several blank wells:
   their mean), per staining (replicate group) and bead, each technical replicate kept separate, nothing pooled:
   - `net` = replicate median - blank (this is model A); `net_mean`, `net_sd` (n - 1), `n`;
   - `fold` per replicate = replicate median / max(blank, `sbFloor`);
   - `SB` = mean of the replicate medians / max(blank, `sbFloor`), floor 500 a.u.; `log2SB`, empty when S/B <= 0;
   - `detected` = n >= 2, every net > 0 and S/B >= `sbDetect` (2); empty without a blank.
   Floor and threshold are visible, editable limits (exported, covered by `limits_changed`). They are conventions of
   the laboratory's workbooks, not validated limits of detection. **Difference from those workbooks:** they drop
   medians from fewer than 5 events; the plugin keeps them and flags the row (`very_low_events`, `low_events`,
   `blank_...`, `events_min`). The flags of the sample and control wells travel with each row. The table, the
   sheets and `run` (`control`) name the control used.
   **Isotype wells** (role `isotype_only`): wells with the sample, stained with an isotype antibody instead of the
   detection antibody. They replace the blank as the control, with the same formulas: net = replicate - isotype, S/B =
   mean / max(isotype, floor), log2 S/B, fold, detected. Several isotype wells: their mean, and each well's median is
   shown. **The blank is not subtracted first:** it cancels in net, but subtracting it from both would change S/B.
   Beads-only blanks of isotype wells stay blanks and play no part here.
   - Role by name: "isotype" or "iso control", or "iso", "IgG", "mIgG1", "REA control" where the name has no detection
     antibody (TSPN, CD143) and no word about depletion ("IgG depleted plasma" is a sample; with an antibody in the name
     it is reported). Else set the role in the layout table. These are the wells; the isotype **beads** (REA control,
     mIgG1 control) are bead populations in every well and are used only by model B and `negative_isotype`.
   - Pairing: by the same donor and other words and compatible dyes in the name; further reagents of the isotype well
     must be in the sample, and the closest wins. Or by hand: column `isotype_group` in the layout table (a group name,
     or the well of an isotype well). None or several: "no isotype" (`no_isotype`), empty calculated columns.
   - The isotype antibody is read on one detector. On the other detector the "isotype" value is whatever else those
     wells carry: use the rows of the detector with the isotype antibody. `isotype_other_dye` is set when the name of
     the isotype well states another dye than the reporter's; without a dye in the name the plugin cannot know.
   - The other tables (`summary`, `donors`, `beads`) stay blank-subtracted in every mode.
   **Tetraspanins** (the former normalisation, off for new analyses): model A divided by the mean model A of CD9, CD63
   and CD81 in the same well; not computed when one of them has no value or the mean is not positive. A marker blocked
   by MicroBeads can be taken out, for all wells and recorded in `run` (v1.6). When a tetraspanin gate is doubtful
   (`reference_map`), the normalised rows of the other beads carry `norm_reference_map`. Its columns are left out of
   tables and exports when it is off. `tspn_check` runs in every mode, on the tetraspanins not taken out.
6. **Replicates (D10).** Mean, SD (n - 1), CV and n of model A per replicate group and bead; n is the number of values
   used; only failed wells (empty gate, `failed` in the layout) are left out.
   **Donors (v1.5):** per `condition`, `dose` and bead, first the mean of each donor's wells, then mean, SD (n - 1) and CV of
   these donor means, so that n is the number of donors and not of wells (sheet `donors`; flags `n_donors_lt_3`,
   `unequal_wells`, `several_blank_groups`). Conditions are compared by staining and words, not by spelling; without a
   condition the blank group tells the stainings apart. No test is computed.
7. **Detection (D12).** Values are continuous; `detected` (step 5) is a rule of thumb, not a test. A value near 0 is
   not evidence that a marker is absent (the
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
   says dyes, and nothing in it can be read in this reporter. A dye belongs to the reagent beside it, not across "+" or
   "and"; TSPN and CD143 antibodies are APC unless the name gives them another dye. So "TSPN + Apo 405" has no flag in
   APC. A reagent whose dye is not in the name counts as possibly readable, and a note names the wells, as for the
   Apotracker of "Apo+Dura 405" in APC. A name without any dye is not flagged. `tspn_check` still leaves out every well
   whose stated dyes are all read elsewhere); plate: `gates_not_confirmed`, `gates_outdated` (another template opened since),
   `reference_missing`, `gate_corrected`, `layout_other_samples`.
   v1.7, plate: `blank_by_position`; `blank_check` (90th percentile over the bead medians of a well: a blank more than 2 times
   brighter than a sample of its staining in either reporter, or, for blanks by position, no staining with samples more than
   2 times brighter than the blank; limit provisional).
   v1.8: `outside_singles` (bead, samples only): of all events in the well's bead gate, the share outside its
   single-bead gate is more than `outsideSingles` (0.20) above the mean share of the well's blank group for the same
   bead; without a usable blank the plain share is compared with the same limit. Blanks are never flagged. Bead columns
   `outside_singles` and `above_fsc` (part of the outside events at or above the upper FSC limit). Doublets and
   aggregates count as outside events too, so the share has a baseline in every well. `tspn_check` (well): a sample
   stained with the tetraspanin mix in which the highest of CD9, CD63 and CD81 (without those taken out of "Normalize
   to") is below `tspnRatio` (0.10) times the highest marker, by model A; the highest
   marker is taken among markers with at least `veryLowEvents` events; not made when one of the three tetraspanin beads
   has fewer than that, or when all three are taken out. It means the bead names or the
   kit may not match, not proof: some EVs lack tetraspanins.
   Provisional limits of v1.8: `mapOffset` 0.10, `mapGain` 1.30, `minEvents` 500, `minCaptured` 0.30,
   `outsideSingles` 0.20, `tspnRatio` 0.10.
   The limits are
   adjustable; those marked provisional in the specification are not yet validated. `run` holds every limit used
   (`setting_*`) and those that differ from the defaults (`limits_changed`, also a plate flag and a note; v1.9).
   **Margin of the common shift (v1.9):** 1 minus the events at the next best position (more than 0.15 decades away)
   divided by the events at the chosen shift, shown in the gating card and in `run` (`map_margin`). It is a number only:
   no limit is set, because no wrong shift is known against which one could be chosen.
   **One template for several plates:** open the plate's FCS files, then in "1. Template and reporter" press "Open
   CytExpert .xit" with the experiment that holds the template, not the plate's own (opening the plate's .xit makes its
   gates the template). The layout is then read from the tube names in the FCS files (`TBNM`), and a note says that the
   files do not belong to the opened experiment. Create or re-create the gates. Check the layout: a tube renamed after
   acquisition keeps its old name in the FCS file. The file name of the template is in `run` (`gate_source`).
9. **Export.** With "control well" or "isotype wells": first `normalized` (one row per staining and bead: sample and blank wells, every
   replicate, blank, net, mean, SD, n, fold, S/B, log2 S/B, detected, minimum events, flags) and the bead x staining
   matrices `net`, `SB`, `log2SB`, per reporter. Then `donors`, `summary`, `beads`, `wells`, `blanks`, `gates`, `run` as CSV or one Excel workbook (all tables per reporter, and `gate_points`: the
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

- The common shift covers +-0.30 decades; the per-bead step then moves a bead by at most half the way to its
  neighbour. A sparse bead beside a much larger population can still take part of that population without coming close
  enough to be flagged: look at every gate before confirming.
- One gate set per plate: wells in another position than the rest are flagged `bead_map`, not gated separately.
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
