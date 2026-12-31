# MACSPlex plugin: development log and handoff

What was done on branch `claude/happy-carson-6hiulb`, why, what was checked, and what is open. The method itself is specified in
[src/plugins/macsplex/README.md](../src/plugins/macsplex/README.md); the analysis protocol with its literature is
[MACSPLEX_ANALYSIS_PROTOCOL.md](MACSPLEX_ANALYSIS_PROTOCOL.md).

This repository is public. This file contains no measured data and no details of experiments; those stay with the lab.

## State

- Plugin 0.6.0, method v1.7, plugin API v1. No pull request has been opened.
- **The gates have not been tested in this work on real raw events** (see "Checked and not checked").

## What was done

| Commit | Method | Change |
| --- | --- | --- |
| `1d6b42f` | v1.3 | Analysis protocol written from the manufacturer's instructions, peer-reviewed MACSPlex papers and guidelines, each step graded by its evidence |
| `b67fe0f` | v1.3 | Plugin branch `macsplex-plugin` merged in |
| `476dc63` | v1.4 | Plate layout read from the CytExpert `.xit` and the FCS tube names; blanks paired by staining |
| `c5f6572` | v1.5 | Donors read from the names; donor table with n = donors |
| `3753bba` | v1.6 | Fixes after two independent code reviews: normalization with a missing tetraspanin, compensation warning, unconfirmed gates marked DRAFT, second reporter, gate export |
| `dd0d5fb` | v1.7 | Names of real plates: duramycin, streptavidin alone, AF647, the CytExpert form "01-NAME-A1"; blanks by position when no name says blank; check of the blanks |

Only v1.6 changed a result: normalized values are no longer computed from two tetraspanins when the third has no value.
Recalculate normalized values exported with v1.5 or older if a tetraspanin has `missing_blank`.

## Decisions and reasons

- **Layout without manual selection.** Users name their wells in CytExpert already. The names are read; anything unclear becomes a
  note and `no_blank`, never a guess.
- **Blanks belong to a staining, not to a place.** Reagent background differs between stainings, so a sample is given only blanks
  with its own staining.
- **Blanks by position (v1.7) are an assumption, and flagged as one** (`blank_by_position`). The rule applies only if every name is
  known detection reagents and nothing else, in unbroken runs of 4 or more wells. Runs of 3 are left alone, because they are more
  likely 3 replicates without a blank. `blank_check` warns if such a blank does not look like one. It can be switched off.
- **"SA" is a staining only when it stands alone.** Beside another reagent it carries the dye, or is a sample's initials.
- **n is the number of donors.** Wells of one donor are averaged first. No significance test is computed.
- **Nothing is removed silently.** Flags never change a value; only failed wells are left out, and that is recorded.

## Checked and not checked

| Check | Result |
| --- | --- |
| Full test suite at v1.7 | 891 passed, 66 skipped, 0 failed |
| Type check | Clean |
| Layout of one real plate against its bench sheet | All wells correct with v1.7; with v1.6 no blank was found |
| Counts, medians and blank subtraction against a CytExpert statistics export | Agree, **but on stand-in FCS files built from that same export**. This tests reading and arithmetic only |
| Gates on real raw events, template and aligned | **Not done** |
| v1.4 to v1.7 against the Python reference `macsplex_ref` | **Not done** (v1.3 was compared) |
| Limits marked provisional (e.g. 10,000 single beads, 30% CV) | **Not validated** |

The first-well rule has been tried on a single real plate layout.

## Open points

1. Run the plugin on real FCS files and compare events and medians per bead and well with the CytExpert export, first with the
   template gates as they are, then aligned.
2. If beads are missing in sample wells, compare FSC/SSC inside and outside the single-bead gate, blanks against samples.
   Aggregates of different beads add up in FITC and PE and leave the bead gates, so counts outside the single gate are a lower limit.
3. The preset for the violet reporter follows the pulse parameter (area or height) of the first reporter. Check that it is the one
   the lab uses.
4. Compare v1.7 with `macsplex_ref`.
5. Replace provisional limits with values from an assay precision study (protocol, section 5).

## Working on it

- `npm ci`, then `npx tsc --noEmit -p .` and `npx vitest run --dir tests`.
- MACSPlex tests only: `npx vitest run --dir tests tests/macsplex tests/cytexpert_xit`.
- App: `npm run dev`.
- Scripts and tests that use lab files belong in `tests/lab_local*`, which is git-ignored, as are `*.fcs` files. **`.xit`, `.xlsx`
  and `.csv` files are not ignored:** keep them outside the checkout, and stage files by name.
- A change of the method needs a new `METHOD_VERSION` in `compute.ts`, the README and the protocol, and a synthetic test.
