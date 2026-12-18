# EasyEDA Document Source Format Specifications (Bundled as `easyeda-format`)

> In the `dsh-easyeda-official` plugin, the document source format documents are **not** missing: they are bundled as the companion `easyeda-format` skill at `../../easyeda-format/` (`SKILL.md`, `primitives/`, `documents/`, `schemas/`, `examples/`). This directory is only a pointer.

## When you need them

When a task requires analyzing or modifying EasyEDA document source directly instead of operating through the API, for example:

- Understanding the source structure and the meaning of its fields
- Generating compatible document source that EasyEDA can import
- Editing source data that will later be imported back into EasyEDA

## How to use them

Load the `easyeda-format` skill (plugin path: `skill/easyeda-format`). Read its `SKILL.md` first, then load only the relevant `primitives/` / `documents/` / `schemas/` / `examples/` entries. Do not download or unpack format archives into this skill's directory.
