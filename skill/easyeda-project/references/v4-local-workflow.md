# V4 local EPRJ3 workflow

Read for local file-based `.eprj3` creation/editing or its client handoff. This
reference coordinates tools and evidence; exact record schemas and script
options remain in the two official Skills.

## 1. Freeze target and permission

Identify the absolute project path, name, exact index/schematic/page/PCB,
mechanical constraints and authorized changes. For existing files, record the
saved baseline and confirm whether the client has unsaved edits. Preserve the
baseline according to the user's backup policy. Creation uses a new target;
never initialize over an existing project. Resolve conflicting editor/file
versions with the user before writing.

**Done:** identity, constraints, saved state and edit scope are unambiguous.
Read-only learning ends at source inspection and evidence collection; no
creation/edit/cleanup/open-and-save sequence is implied.

## 2. Load the file tools and stage-specific design Skill

- `easyeda-eprj3`: project skeleton, symbols/devices/footprints, wiring and PCB
  primitives; inspect the installed version's script help and presets.
- `easyeda-format`: type index, document/primitive definitions, real-client
  records and schemas; read relevant definitions before generating records.
- `hardware-architecture`, `schematic-design`, or `pcb-layout`: load only the
  current design stage, preserving exact calculations, Pin→Pad→Net, mechanical
  constraints and readability.

Both official Skills are required. The companion format skill is bundled as
`easyeda-format` (in this plugin: `skill/easyeda-format`); pass its actual
installed directory to `--format-skill`, not an invented alias.
Prepare Node.js, dependencies, libraries and exact datasheets before offline
use. Client offline mode does not remove an AI service's network dependency.

**Done:** tool paths/versions and required design inputs are available; missing
sources or dependencies are explicitly reported, not guessed.

## 3. Author and obtain fresh file evidence

Use the official documented Node scripts with explicit target paths. Prefer
verified presets; custom symbols/footprints need exact datasheet geometry,
Pin 1/polarity and pin-to-pad mapping. Keep a pin→net plan and module layout.
Read the saved target files after changes; check semantic connectivity and
component envelopes, not just counts or coordinate syntax.

Agent commands (`easyeda blocks`, `easyeda doc reload`, daemon/Connector calls)
are not part of this route. Library lookup uses the file tool's library command;
refresh means reading the newly saved files and, when necessary and authorized,
reopening the exact project in the client after resolving unsaved state.

**Done:** requested records are written to only the allowed targets; the fresh
readback matches the planned pins, nets, placements and document identities.

## 4. Separate format checks from client acceptance

Run the official project `scripts/validate.js --dir <project>` and relevant
format/schema validation; use `scripts/tools/audit-format.js --format-skill
<actual-companion-path>` as required by the installed tool's workflow. Record
errors/warnings and repair within scope. These checks prove only their format
boundary, not electrical or physical correctness.

When client access is available, verify the exact opened project; perform
native ERC/DRC, netlist consistency, overlap/readability, top view, physically
flipped/mirrored bottom view and 3D review as applicable. In authorized PCB
implementation, rebuild pours after relevant edits and before final DRC:
writing a POUR region alone does not prove fresh filled copper. Missing GUI,
netlist or native-check capability is an unverified gate, not an excuse to
activate Agent or claim zero DRC errors from static validation.

**Done:** each format/electrical/geometric/visual gate has a current result or
explicit unverified status tied to the exact saved version.

## 5. Handoff

Export only when requested/authorized and use one saved, read-back, verified
version for manufacturing outputs. Report path, document scope, tool/client
versions, performed changes, validation evidence, remaining gaps and whether
client opening, visual review or physical tests actually occurred.

**Done:** every requested artifact is accounted for and no claim exceeds its
evidence. A file project exists independently of any active editor connection.
