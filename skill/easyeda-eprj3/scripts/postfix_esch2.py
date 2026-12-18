#!/usr/bin/env python3
"""Post-process EasyEDA .esch2 files after an easyeda-eprj3 client build.

The official build hides wire net labels via the editor API, which is a no-op on
EasyEDA Pro 4.1.128 (sch_PrimitiveAttribute.getAll() does not expose the wire NET
labels).  This script edits the generated source files directly, keeping all
electrical data (net names are preserved; only valueVisible is flipped).

 What it does
   1. hide wire NET value labels        (valueVisible -> false; net identity kept)
   2. sync visible Name to design name  (library Name is often the MPN, e.g. 100nF cap
                                         shows "CC0603KRX7R9BB104")
   3. optionally hide pin-number text of dense symbols
        --hide-pinnum REF[,REF...]     explicit refs
        default: any part whose partId starts with TYPE-C-31-M-12 (16P USB-C)
   4. optionally move designators      --move REF:x,y  (repeatable)

Usage
   python postfix_esch2.py <project_dir> [--design design.json]
                           [--hide-pinnum REF,REF] [--move REF:x,y]...

Run AFTER `build.js --schematic-only` (or full build), then validate the project
(`easyeda_format_validate` or `node scripts/validate.js`) and reload the editor.
"""
import argparse
import glob
import json
import os
import sys


def jdump(obj):
    return json.dumps(obj, separators=(',', ':'), ensure_ascii=False)


def split_line(line):
    """Return (parts, trailing) with parts = list of parsed JSON dicts; or (None, None)."""
    if '||' not in line:
        return None, None
    trail = line.endswith('|')
    s = line[:-1] if trail else line
    segs = s.split('||')
    try:
        parts = [json.loads(x) for x in segs]
    except Exception:
        return None, None
    return parts, trail


def join_line(parts, trail):
    return '||'.join(jdump(p) for p in parts) + ('|' if trail else '')


def process(path, name_by_ref, move_desig, hide_pinnum_refs, hide_pinnum_prefixes):
    counts = {'net': 0, 'name': 0, 'move': 0, 'pinnum': 0}
    lines = open(path, encoding='utf-8').read().split('\n')
    parsed = []
    ref_of_comp = {}
    comp_part = {}
    pin_part = {}
    for ln in lines:
        parts, trail = split_line(ln)
        parsed.append((parts, trail))
        if not parts:
            continue
        h = parts[0]
        b = parts[1] if len(parts) > 1 else None
        t = h.get('type')
        if t == 'ATTR' and isinstance(b, dict) and b.get('key') == 'Designator':
            ref_of_comp[b.get('parentId')] = b.get('value')
        elif t == 'COMPONENT' and isinstance(b, dict):
            comp_part[h.get('id')] = b.get('partId')
        elif t == 'PIN' and isinstance(b, dict):
            pin_part[h.get('id')] = b.get('partId')
    # pin ids of hidden-pin-number components
    hide_pins = set()
    for cid, ref in ref_of_comp.items():
        pid = comp_part.get(cid)
        if ref in hide_pinnum_refs or any(str(pid or '').startswith(p) for p in hide_pinnum_prefixes):
            for pin, pp in pin_part.items():
                if pp == pid:
                    hide_pins.add(pin)
    out = []
    for (parts, trail), ln in zip(parsed, lines):
        if not parts:
            out.append(ln)
            continue
        h = parts[0]
        b = parts[1] if len(parts) > 1 else None
        if h.get('type') == 'ATTR' and isinstance(b, dict):
            ref = ref_of_comp.get(b.get('parentId'))
            key = b.get('key')
            ch = False
            if key == 'NET' and b.get('valueVisible') is True:
                b['valueVisible'] = False
                counts['net'] += 1
                ch = True
            elif key == 'Name' and b.get('valueVisible') is True and ref in name_by_ref and name_by_ref[ref]:
                if b.get('value') != name_by_ref[ref]:
                    b['value'] = name_by_ref[ref]
                    counts['name'] += 1
                    ch = True
            elif key == 'Designator' and b.get('value') in move_desig:
                nx, ny = move_desig[b['value']]
                if b.get('x') != nx or b.get('y') != ny:
                    b['x'] = nx
                    b['y'] = ny
                    counts['move'] += 1
                    ch = True
            elif key == 'Pin Number' and b.get('valueVisible') is True and (
                    b.get('parentId') in hide_pins or str(b.get('partId', '')).startswith(tuple(hide_pinnum_prefixes))):
                b['valueVisible'] = False
                counts['pinnum'] += 1
                ch = True
            if ch:
                out.append(join_line(parts, trail))
                continue
        out.append(ln)
    open(path, 'w', encoding='utf-8', newline='\n').write('\n'.join(out))
    return counts


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('project_dir')
    ap.add_argument('--design', default=None, help='design.json (default: <project_dir>/../design.json or ./design.json)')
    ap.add_argument('--hide-pinnum', default='', help='comma separated refs whose pin numbers are hidden')
    ap.add_argument('--move', action='append', default=[], metavar='REF:x,y', help='move designator to x,y')
    args = ap.parse_args()

    proj = os.path.abspath(args.project_dir)
    design_path = args.design
    if not design_path:
        for cand in (os.path.join(proj, 'design.json'), os.path.join(os.path.dirname(proj), 'design.json')):
            if os.path.isfile(cand):
                design_path = cand
                break
    name_by_ref = {}
    if design_path and os.path.isfile(design_path):
        design = json.load(open(design_path, encoding='utf-8'))
        name_by_ref = {p['id']: p.get('name') for p in design.get('parts', [])}
    move_desig = {}
    for m in args.move:
        ref, xy = m.split(':', 1)
        x, y = xy.split(',', 1)
        move_desig[ref] = (float(x) if '.' in x else int(x), float(y) if '.' in y else int(y))
    hide_refs = {r.strip() for r in args.hide_pinnum.split(',') if r.strip()}
    hide_prefixes = ['TYPE-C-31-M-12']

    tot = {'net': 0, 'name': 0, 'move': 0, 'pinnum': 0}
    for f in sorted(glob.glob(os.path.join(proj, 'sch', '*', '*.esch2'))):
        c = process(f, name_by_ref, move_desig, hide_refs, hide_prefixes)
        print(os.path.basename(f), c)
        for k in tot:
            tot[k] += c[k]
    print('total', tot)


if __name__ == '__main__':
    main()
