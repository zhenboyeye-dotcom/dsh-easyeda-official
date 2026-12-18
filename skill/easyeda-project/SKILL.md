---
name: easyeda-project
description: Select the access route and verify a named EasyEDA Pro schematic or PCB. Use for V4 local EPRJ3 workflows, existing-project reads, authorized operations, or acceptance evidence; distinguish file authoring, GUI inspection, legacy V3 Agent access, and quality gates.
---

# EasyEDA Project

Keep project scope, operation backend, and acceptance evidence separate. First
identify the exact project, document/page, client version, saved-file version,
and allowed actions. Choose one access route below; quality gates can follow
any route and do not authorize changes.

## Access route

### V4 local EPRJ3 — preferred for new file-based work

For a V4.1+ local `.eprj3` creation or authorized edit, use the official
`easyeda-eprj3` **and** `easyeda-format` together (both are bundled in this
plugin under `skill/`). Read
[V4 local workflow](references/v4-local-workflow.md) for file/client handoff,
validation and limits. This route does not start the community Agent, daemon,
or Connector, and does not imply access to the currently open window.

Read a user-specified existing project as source data for review; do not run
creation or mutation scripts merely to learn it. Resolve disk versus unsaved
editor conflicts before file writes. If either official Skill is unavailable,
report the missing dependency; install only within the user's authorization.

**Route ready:** target paths and pages, saved state, task permissions and both
required Skills are identified. An existing project is never silently replaced.

### GUI inspection and native checks — either client generation

Use the available computer-use/visual tools for the named project when live
window inspection or native checks are needed. Load only the matching supplement:

- schematic, library association, bus, simulation or schematic-to-PCB update:
  [practical schematic workflows](references/live/references/practical-schematic-workflows.md)
- PCB setup, rules, pours, DRC or manufacturing export:
  [practical PCB workflows](references/live/references/practical-pcb-workflows.md)
- manufacturing output or physical bring-up:
  [manufacturing and bring-up](references/live/references/manufacturing-and-bring-up.md)

The `live/` directory name is historical: these GUI supplements do not require
Agent activation. Retain useful menu/mouse paths; if the current UI differs,
locate and verify the equivalent semantic action visually. Screenshots prove
visual state, not pin/net connectivity. Strictly read-only work excludes edits,
pour rebuilding, automatic fixes, exports and saves; classify missing evidence.

**Route ready:** the actual window identifies the intended project/document,
and the permitted read/check actions and evidence source are clear.

### Legacy V3 Agent live-operation — explicit compatibility route

For a task explicitly choosing the historical V3 CLI/daemon/Connector route,
read [legacy live-operation](references/live/REFERENCE.md) and only its relevant
references. Verify current versions, capabilities and the named document;
historical ports and health snapshots are not current evidence. Use typed
operations, then fresh readback after each change. Tool maintenance belongs to
offline file/format authoring is handled by `easyeda-eprj3` and
`easyeda-format`; this bundle intentionally ships no legacy V3 Agent/daemon
tooling.

A generic request to connect to EasyEDA does not select this legacy backend.
A paused channel stays paused unless the user explicitly requests re-enabling.
Agent commands such as `easyeda blocks` and `easyeda doc reload` apply only here,
not to V4 file authoring. V3 is this repository's historical baseline, not a
claim that all future V4 Agent compatibility is impossible.

**Route ready:** the user selected the Agent path, activation is authorized,
and current window/document identity and typed capabilities are verified.

## Independent quality gates

For audits, review or completion decisions, read
[quality gates](references/quality/REFERENCE.md) and only relevant references.
Interpret legacy tool-specific commands within the selected backend; use V4
file readback and available native client checks instead of starting Agent.
Evidence acquisition and quality judgment are distinct phases.

- Confirm pin→net/NC and Pin→Pad mapping, source/PCB consistency and exact versions.
- Keep format validation, native ERC/DRC, geometric overlap/readability checks
  and top/bottom/3D visual review as separate results. Format-valid is not
  electrically correct; daemon health is not named-project access.
- In authorized PCB implementation, rebuild pours after relevant changes before
  final DRC. In read-only review, report stale results rather than rebuilding.
- Bind Gerber/BOM/coordinates and other outputs to the same saved, read-back,
  checked version. Mark unavailable checks `unverified`, not passed.

## Design judgment and completion

Use `hardware-architecture` for requirements and resource contracts,
`schematic-design` for circuits/pins/values, and `pcb-layout` for layout/routing
and manufacture. Load only the current stage. The shared community v1.1.1
reference corpus supplies design experience; its Agent commands stay scoped to
legacy access. Do not relabel it as the official V4 file-tool corpus.

Complete only when every requested output is accounted for, the selected route
has fresh evidence, unresolved findings are classified, and the report clearly
separates accessed, changed, saved, exported, reviewed and physically tested.
