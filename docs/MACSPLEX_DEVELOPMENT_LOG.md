# MACSPlex plugin: development log and handoff

What was done on branch `claude/happy-carson-6hiulb`, why, what was checked, and what is open. The method itself is specified in
[src/plugins/macsplex/README.md](../src/plugins/macsplex/README.md); the analysis protocol with its literature is
[MACSPLEX_ANALYSIS_PROTOCOL.md](MACSPLEX_ANALYSIS_PROTOCOL.md).

This repository is public. This file contains no measured data and no details of experiments; those stay with the lab.

## State

- Plugin 0.9.1, method v2.1, plugin API v1. No pull request has been opened.
- Method v1.8 was run read-only on real raw events; the gate positions have not yet been judged by a person (see "Checked and
  not checked").

## What was done

| Commit | Method | Change |
| --- | --- | --- |
| `1d6b42f` | v1.3 | Analysis protocol written from the manufacturer's instructions, peer-reviewed MACSPlex papers and guidelines, each step graded by its evidence |
| `b67fe0f` | v1.3 | Plugin branch `macsplex-plugin` merged in |
| `476dc63` | v1.4 | Plate layout read from the CytExpert `.xit` and the FCS tube names; blanks paired by staining |
| `c5f6572` | v1.5 | Donors read from the names; donor table with n = donors |
| `3753bba` | v1.6 | Fixes after two independent code reviews: normalization with a missing tetraspanin, compensation warning, unconfirmed gates marked DRAFT, second reporter, gate export |
| `dd0d5fb` | v1.7 | Names of real plates: duramycin, streptavidin alone, AF647, the CytExpert form "01-NAME-A1"; blanks by position when no name says blank; check of the blanks |

**Method v1.8** (not yet committed): bead codes of the datasheet and an order check of the bead names; alignment of the
whole map, then all beads moved together (k-medians, Lloyd 1982) instead of each alone; default reference well from the sample wells; per-well check of the gate position with a
review list and recorded decisions; `outside_singles` against the blank; `tspn_check`. It changes the gates made by
alignment. Analyses of v1.7 must be gated and confirmed again.

**Method v1.9** (not yet committed): flags, notes, exported information and the confirmation state only; no gate position,
count or value changes. `reference_map` on the rows of a doubtful bead in all tables; `bead_map` / `bead_map_na` on rows
that use a well that does not fit (`blank_bead_map`, `unstained_bead_map` for indirect use); `reference_failed` when the
reference well of the gates is marked failed (needs a decision); the margin of the common shift exported (`map_margin`),
without a limit; "few events" and "own move too far" stay after a gate was dragged; `limits_changed`. A saved v1.8
analysis opens, but loses its confirmation if such a bead was dragged or the reference well is marked failed.
Not covered: a doubtful tetraspanin bead does not flag the normalized values of the other beads of the well.

**Method v2.0, plugin 0.9.0** (not yet committed), after use of the page:

- Beads-only wells can be chosen by position (first / last well of each staining, a plate column or row); "Apotra" is
  read as Apotracker (one unknown word had stopped the first-well rule for a whole plate); a missing blank is said in a
  warning, and the replicate table shows the measured wells instead of n = 0.
- Normalisation to the control well (net, fold, S/B with floor 500, log2 S/B, detected at S/B 2) per technical
  replicate, with long and wide export sheets; tetraspanin normalisation off, also in older saved analyses (they
  open as "control well"); `norm_reference_map`.
- Isotype control wells (role `isotype_only`, now also read from the names) as a second control, paired by name or by
  `isotype_group`; tested on synthetic files only, no real plate with isotype wells was available.
- The Excel export is one function (`export.ts`), tested through the app's writer.
- The formulas were compared with the laboratory's workbooks, and medians, events and gates with v1.9 (unchanged).
  The page was not clicked through in a browser.

A different reference well can result where blanks are now recognised (in v2.0 blanks were never the default; from v2.1
they can be, and are not flagged).

Only v1.6 changed a result of the calculations: normalized values are no longer computed from two tetraspanins when the third has no value.
Recalculate normalized values exported with v1.5 or older if a tetraspanin has `missing_blank`.

Method v2.1 (plugin 0.9.1), not yet committed at the time of writing:

- **Default reference well.** Four rules were compared on several real plates against a criterion written beforehand
  (gates far from their density peak first, then the number of doubtful beads): the previous rule (sample with the most
  single beads), the same with blanks, and the largest smallest bead population with or without blanks. No rule put a
  gate more than 0.10 decades from its peak. The one with the fewest doubtful beads was taken: sample or blank well with
  the largest smallest bead population. Limits: few plates, peaks named through templates, and the margin over "most
  single beads including blanks" was one bead. Medians of beads with few events change with the gate placement. The
  gate check compares reporter medians in the reference well, which in a blank are near background, so it can flag more
  rows.
- **`other_dye`.** It was raised for co-stainings in which one antibody is read in this detector. Dyes are now assigned
  to the reagent beside them; see the README. `tspn_check` is unchanged.

## Decisions and reasons

- **Layout without manual selection.** Users name their wells in CytExpert already. The names are read; anything unclear becomes a
  note and `no_blank`, never a guess.
- **Blanks belong to a staining, not to a place.** Reagent background differs between stainings, so a sample is given only blanks
  with its own staining.
- **Blanks by position (v1.7) are an assumption, and flagged as one** (`blank_by_position`). The rule applies only if every name is
  known detection reagents and nothing else, in unbroken runs of 4 or more wells. Runs of 3 are left alone, because they are more
  likely 3 replicates without a blank. `blank_check` warns if such a blank does not look like one. It can be switched off.
- **"SA" is a staining only when it stands alone.** Beside another reagent it carries the dye, or is a sample's initials.
- **The bead map is checked per well, with one gate set per plate.** A well in another position is flagged and decided by a
  person; it is not gated separately and nothing is retuned to make it pass.
- **Events outside the single-bead gate are compared with the blank**, because doublets are present in every well.
- **n is the number of donors.** Wells of one donor are averaged first. No significance test is computed.
- **Nothing is removed silently.** Flags never change a value; only failed wells are left out, and that is recorded.

## Checked and not checked

| Check | Result |
| --- | --- |
| Full test suite at v1.7 | 891 passed, 66 skipped, 0 failed |
| Full test suite at v1.9 | 952 passed, 66 skipped, 0 failed |
| Full test suite at v2.1 | 977 passed, 66 skipped, 0 failed |
| v2.1 in the browser | Part of one real plate: default reference, gates, review list and result table. The Excel button and isotype wells were not tried in the browser |
| Type check | Clean |
| v1.9 against v1.8 on several real plates, read-only | Every number identical; only flags, versions and the new `run` rows differ. The page was not clicked through in a browser |
| Layout of one real plate against its bench sheet | All wells correct with v1.7; with v1.6 no blank was found |
| Counts, medians and blank subtraction against a CytExpert statistics export | Agree, **but on stand-in FCS files built from that same export**. This tests reading and arithmetic only |
| Method v1.8 on several real plates, read-only | Runs; on a plate with two gate positions the wells of the other position were flagged. Gate positions not yet judged by a person |
| Alignment on real plates | Moving each bead alone put two gates on one population; replaced by moving all beads together. Compared with density peaks: mostly equal or better. A sparse bead can still take part of a larger neighbouring population. Shared events, too few own events and stopped beads are now listed per bead for a decision; these checks do not find every wrong gate |
| Timing of the per-well check | A few seconds the first time for a plate, then cached |
| Events and medians of aligned gates against CytExpert | Done on two real plates: the middle ratio of the replicate medians is close to 1, but beads with few events differ clearly, more on one plate than on the other. No limit was set beforehand, so this is a description and not a pass |
| Isotype wells as the control | Synthetic data only |
| v1.4 to v1.7 against the Python reference `macsplex_ref` | **Not done** (v1.3 was compared) |
| Limits marked provisional (e.g. 10,000 single beads, 30% CV) | **Not validated** |

The first-well rule has been tried on a single real plate layout.

## Open points

0. Judge the gate plots of real plates by eye, above all sparse beads beside large populations. Alignment on the events of
   several wells, on one blank or on all blanks was tried and was not clearly better.
1. With a blank as the reference well, decide whether the gate check should compare reporter medians in a sample well
   or over all wells only. Decide whether `tspn_check` should be asked in co-stainings such as "TSPN + Apo 405", and
   whether a name without a dye (TSPN or CD143 alone) should carry `other_dye` in the violet table (it does not).
2. Find out why beads with few events differ from CytExpert on one plate, and how much their values depend on the reference
   well. Set a limit for agreement before the next comparison.
3. If beads are missing in sample wells, compare FSC/SSC inside and outside the single-bead gate, blanks against samples.
   Aggregates of different beads add up in FITC and PE and leave the bead gates, so counts outside the single gate are a lower limit.
4. The preset for the violet reporter follows the pulse parameter (area or height) of the first reporter. Check that it is the one
   the lab uses.
5. Compare the current version with `macsplex_ref`.
6. Replace provisional limits with values from an assay precision study (protocol, section 5).

## Working on it

- `npm ci`, then `npx tsc --noEmit -p .` and `npx vitest run --dir tests`.
- MACSPlex tests only: `npx vitest run --dir tests tests/macsplex tests/cytexpert_xit`.
- App: `npm run dev`.
- Scripts and tests that use lab files belong in `tests/lab_local*`, which is git-ignored, as are `*.fcs` files. **`.xit`, `.xlsx`
  and `.csv` files are not ignored:** keep them outside the checkout, and stage files by name.
- A change of the method needs a new `METHOD_VERSION` in `compute.ts`, the README and the protocol, and a synthetic test.
