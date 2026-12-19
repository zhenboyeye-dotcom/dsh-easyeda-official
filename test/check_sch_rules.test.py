#!/usr/bin/env python3
"""Regression tests for the 0.6.1 schematic readability gates.

Synthetic .esch2 fixtures only: no live project, editor, or network required.
Run from the repository root: python test/check_sch_rules.test.py
"""
import importlib.util
import json
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "skill" / "lceda-sch-rules" / "scripts" / "check_sch_rules.py"
_spec = importlib.util.spec_from_file_location("check_sch_rules", SCRIPT)
checker = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(checker)


def _line(outer, inner):
    return json.dumps(outer, ensure_ascii=False) + "||" + json.dumps(inner, ensure_ascii=False) + "|"


def _doc(doc_type, uuid):
    return _line({"type": "DOCHEAD"}, {"docType": doc_type, "uuid": uuid})


def _rec(kind, rid, inner):
    return _line({"type": kind, "id": rid, "ticket": 1}, inner)


def _symbol_docs():
    lines = [
        _doc("SYMBOL", "sym_a4"),
        _rec("META", "META", {"title": "Drawing-Symbol_A4", "docType": 20}),
        _doc("SYMBOL", "sym_r"),
        _rec("META", "META", {"title": "R", "docType": 2}),
        _rec("PIN", "p1", {"x": -10, "y": 0, "partId": ""}),
        _rec("PIN", "p2", {"x": 10, "y": 0, "partId": ""}),
        _doc("SYMBOL", "sym_np"),
        _rec("META", "META", {"title": "Netport-BI", "docType": 19}),
        _rec("PIN", "p1", {"x": 0, "y": 0, "partId": ""}),
        _rec("POLY", "np_body", {"points": [
            {"x": 10, "y": 0}, {"x": 20, "y": 5}, {"x": 30, "y": 5}, {"x": 40, "y": 0},
            {"x": 30, "y": -5}, {"x": 20, "y": -5}, {"x": 10, "y": 0},
        ]}),
        _doc("SYMBOL", "sym_gnd"),
        _rec("META", "META", {"title": "Ground-GND", "docType": 18}),
        _rec("PIN", "p1", {"x": 0, "y": 0, "partId": ""}),
        _rec("POLY", "gnd_bar1", {"points": [{"x": -10, "y": -10}, {"x": 10, "y": -10}]}),
        _rec("POLY", "gnd_bar2", {"points": [{"x": -7, "y": -13}, {"x": 7, "y": -13}]}),
        _rec("POLY", "gnd_bar3", {"points": [{"x": -1, "y": -19}, {"x": 1, "y": -19}]}),
    ]
    return lines


def _write(tmpdir, lines):
    path = pathlib.Path(tmpdir) / "01_MCU_CORE.esch2"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return str(path)


def _good_lines(include_title=True, include_desc=True, visible_net=False, dangling=False, bad_port_rot=False):
    lines = _symbol_docs()
    lines += [
        _doc("SCH_PAGE", "sch_1"),
        _rec("COMPONENT", "a4c", {"x": 0, "y": 0, "rotation": 0}),
        _rec("ATTR", "a4s", {"parentId": "a4c", "key": "Symbol", "value": "sym_a4", "valueVisible": False}),
        _rec("RECT", "b1", {"dotX1": 100, "dotX2": 800, "dotY1": 300, "dotY2": 600,
                            "strokeColor": "#4A7EBB", "strokeStyle": "SHORT_DASH", "strokeWidth": 1,
                            "fillColor": "none", "radiusX": 6, "radiusY": 6}),
    ]
    if include_title:
        lines.append(_rec("TEXT", "t1", {"value": "R1 信号通路", "x": 112, "y": 582,
                                         "color": "#1F4E79", "fontSize": 12, "fontWeight": True}))
    if include_desc:
        lines.append(_rec("TEXT", "d1", {"value": "R1 归属 U1 的 IO 引脚，PCB 贴放时紧贴 U1 引脚。",
                                         "x": 112, "y": 560, "color": "#333333", "fontSize": 9}))
    lines += [
        _rec("COMPONENT", "r1", {"x": 400, "y": 450, "rotation": 0}),
        _rec("ATTR", "r1_des", {"parentId": "r1", "key": "Designator", "value": "R1", "valueVisible": True}),
        _rec("ATTR", "r1_name", {"parentId": "r1", "key": "Name", "value": "10k", "valueVisible": True}),
        _rec("ATTR", "r1_sym", {"parentId": "r1", "key": "Symbol", "value": "sym_r", "valueVisible": False}),
        # Netport-BI extends to +x. On the left of the wire it must be rot=180.
        _rec("COMPONENT", "np_a", {"x": 360, "y": 450, "rotation": 0 if bad_port_rot else 180}),
        _rec("ATTR", "np_a_net", {"parentId": "np_a", "key": "Net", "value": "SIG_A", "valueVisible": True}),
        _rec("ATTR", "np_a_sym", {"parentId": "np_a", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
        _rec("COMPONENT", "np_b", {"x": 440, "y": 450, "rotation": 0}),
        _rec("ATTR", "np_b_net", {"parentId": "np_b", "key": "Net", "value": "SIG_B", "valueVisible": True}),
        _rec("ATTR", "np_b_sym", {"parentId": "np_b", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
        _rec("WIRE", "w1", {"lineGroup": "w1"}),
        _rec("LINE", "l1", {"lineGroup": "w1", "startX": 390, "startY": 450, "endX": 360, "endY": 450, "strokeWidth": 1}),
        _rec("WIRE", "w2", {"lineGroup": "w2"}),
        _rec("LINE", "l2", {"lineGroup": "w2", "startX": 410, "startY": 450, "endX": 440, "endY": 450, "strokeWidth": 1}),
    ]
    for wid, net in (("w1", "SIG_A"), ("w2", "SIG_B")):
        for k in range(3):
            lines.append(_rec("ATTR", f"{wid}_net{k}", {"parentId": wid, "key": "NET", "value": net,
                                                           "valueVisible": bool(visible_net)}))
    if dangling:
        lines += [
            _rec("COMPONENT", "np_free", {"x": 700, "y": 400, "rotation": 0}),
            _rec("ATTR", "np_free_net", {"parentId": "np_free", "key": "Net", "value": "SIG_FREE", "valueVisible": True}),
            _rec("ATTR", "np_free_sym", {"parentId": "np_free", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
        ]
    return lines


def _fanout_lines(pin_count):
    lines = _symbol_docs()
    lines += [_doc("SYMBOL", "sym_ic"), _rec("META", "META", {"title": "U1_TEST_IC", "docType": 2})]
    for i in range(pin_count):
        lines.append(_rec("PIN", f"p{i}", {"x": -50, "y": -75 + i * 10, "partId": ""}))
    lines += [
        _doc("SCH_PAGE", "sch_1"),
        _rec("COMPONENT", "a4c", {"x": 0, "y": 0, "rotation": 0}),
        _rec("ATTR", "a4s", {"parentId": "a4c", "key": "Symbol", "value": "sym_a4", "valueVisible": False}),
        _rec("RECT", "b1", {"dotX1": 100, "dotX2": 1100, "dotY1": 250, "dotY2": 780,
                            "strokeColor": "#4A7EBB", "strokeStyle": "SHORT_DASH", "strokeWidth": 1,
                            "fillColor": "none", "radiusX": 6, "radiusY": 6}),
        _rec("TEXT", "t1", {"value": "U1 全脚扇出测试", "x": 112, "y": 762,
                            "color": "#1F4E79", "fontSize": 12, "fontWeight": True}),
        _rec("TEXT", "d1", {"value": "U1 各 IO 归属本框，PCB 贴放时按功能分组就近引脚。",
                            "x": 112, "y": 740, "color": "#333333", "fontSize": 9}),
        _rec("COMPONENT", "u1", {"x": 550, "y": 500, "rotation": 0}),
        _rec("ATTR", "u1_des", {"parentId": "u1", "key": "Designator", "value": "U1", "valueVisible": True}),
        _rec("ATTR", "u1_name", {"parentId": "u1", "key": "Name", "value": "TEST_IC", "valueVisible": True}),
        _rec("ATTR", "u1_sym", {"parentId": "u1", "key": "Symbol", "value": "sym_ic", "valueVisible": False}),
    ]
    for i in range(pin_count):
        y = 500 - 75 + i * 10
        lines += [
            # netport extends to +x; at the left end of this wire it faces west.
            _rec("COMPONENT", f"np{i}", {"x": 450, "y": y, "rotation": 180}),
            _rec("ATTR", f"np{i}_net", {"parentId": f"np{i}", "key": "Net", "value": f"SIG_{i:02d}", "valueVisible": True}),
            _rec("ATTR", f"np{i}_sym", {"parentId": f"np{i}", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
            _rec("WIRE", f"w{i}", {"lineGroup": f"w{i}"}),
            _rec("LINE", f"l{i}", {"lineGroup": f"w{i}", "startX": 500, "startY": y, "endX": 450, "endY": y, "strokeWidth": 1}),
        ]
    return lines


def _ground_orientation_lines(rotation):
    """Good fixture plus a Ground-GND whose wire leaves its anchor to +x.

    Ground-GND's glyph is below its anchor (local -y); rot 270 points it west
    (away from a +x wire, correct), rot 90 points it east (onto the wire).
    """
    lines = _good_lines()
    lines += [
        _rec("COMPONENT", "gnd1", {"x": 420, "y": 480, "rotation": rotation}),
        _rec("ATTR", "gnd1_net", {"parentId": "gnd1", "key": "Net", "value": "GND", "valueVisible": True}),
        _rec("ATTR", "gnd1_sym", {"parentId": "gnd1", "key": "Symbol", "value": "sym_gnd", "valueVisible": False}),
        _rec("WIRE", "wg", {"lineGroup": "wg"}),
        _rec("LINE", "lg", {"lineGroup": "wg", "startX": 420, "startY": 480, "endX": 450, "endY": 480, "strokeWidth": 1}),
    ]
    return lines


def _rules(issues):
    return [rule for _, rule, _ in issues]


def _parallel_lines(shared_rails):
    """Add a second resistor to _good_lines, optionally on shared rails.

    R1 sits at (400,450) on SIG_A/SIG_B.  R2 at (400,400) has the same net
    pair.  With shared_rails the two 2-pin parts are joined by vertical rail
    wires (the approved C1/C2 ladder) and share the existing net symbols.
    Otherwise R2 gets its own SIG_A/SIG_B netports: electrically identical but
    the opposite of the human-readable shared-rail style.
    """
    lines = _good_lines()
    lines += [
        _rec("COMPONENT", "r2", {"x": 400, "y": 400, "rotation": 0}),
        _rec("ATTR", "r2_des", {"parentId": "r2", "key": "Designator", "value": "R2", "valueVisible": True}),
        _rec("ATTR", "r2_name", {"parentId": "r2", "key": "Name", "value": "10k", "valueVisible": True}),
        _rec("ATTR", "r2_sym", {"parentId": "r2", "key": "Symbol", "value": "sym_r", "valueVisible": False}),
    ]
    if shared_rails:
        lines += [
            _rec("WIRE", "w3", {"lineGroup": "w3"}),
            _rec("LINE", "l3", {"lineGroup": "w3", "startX": 390, "startY": 400, "endX": 390, "endY": 450, "strokeWidth": 1}),
            _rec("WIRE", "w4", {"lineGroup": "w4"}),
            _rec("LINE", "l4", {"lineGroup": "w4", "startX": 410, "startY": 400, "endX": 410, "endY": 450, "strokeWidth": 1}),
        ]
    else:
        lines += [
            _rec("COMPONENT", "np_c", {"x": 360, "y": 400, "rotation": 180}),
            _rec("ATTR", "np_c_net", {"parentId": "np_c", "key": "Net", "value": "SIG_A", "valueVisible": False}),
            _rec("ATTR", "np_c_sym", {"parentId": "np_c", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
            _rec("COMPONENT", "np_d", {"x": 440, "y": 400, "rotation": 0}),
            _rec("ATTR", "np_d_net", {"parentId": "np_d", "key": "Net", "value": "SIG_B", "valueVisible": False}),
            _rec("ATTR", "np_d_sym", {"parentId": "np_d", "key": "Symbol", "value": "sym_np", "valueVisible": False}),
            _rec("WIRE", "w3", {"lineGroup": "w3"}),
            _rec("LINE", "l3", {"lineGroup": "w3", "startX": 390, "startY": 400, "endX": 360, "endY": 400, "strokeWidth": 1}),
            _rec("WIRE", "w4", {"lineGroup": "w4"}),
            _rec("LINE", "l4", {"lineGroup": "w4", "startX": 410, "startY": 400, "endX": 440, "endY": 400, "strokeWidth": 1}),
        ]
    return lines


def _long_title_adjacent_note_lines():
    """Long 12pt title plus a note in the next column on the same band.

    Mirrors 01_MCU: the earlier unscaled glyph estimate falsely collided these.
    """
    lines = []
    for rec in _good_lines():
        if rec.startswith('{"type": "TEXT", "id": "t1"'):
            rec = _rec("TEXT", "t1", {
                "value": "A  ESP32-S3 主控核心：去耦 / 复位 / 启动 / 按键 / I2C 上拉",
                "x": 112, "y": 582, "color": "#1F4E79", "fontSize": 12, "fontWeight": True,
            })
        lines.append(rec)
    lines.append(_rec("TEXT", "d2", {
        "value": "归属：本框器件贴放 U1 引脚，PCB 就近布局。",
        "x": 430, "y": 582, "color": "#333333", "fontSize": 9,
    }))
    return lines


def _overlap_lines():
    lines = _good_lines()
    lines.append(_rec("TEXT", "d2", {
        "value": "这块说明文字故意压住第一行说明文字", "x": 116, "y": 560,
        "color": "#333333", "fontSize": 9,
    }))
    return lines


class CheckSchRulesTest(unittest.TestCase):
    def _check(self, lines):
        with tempfile.TemporaryDirectory() as td:
            return checker.check_sheet(_write(td, lines))[1]

    def test_clean_fixture_has_no_issues(self):
        self.assertEqual([], self._check(_good_lines()))

    def test_visible_net_attrs_warn_once_per_wire(self):
        issues = self._check(_good_lines(visible_net=True))
        self.assertEqual(2, _rules(issues).count("SCH-NF-02"))
        self.assertTrue(all(sev == "WARN" for sev, _, _ in issues))

    def test_title_alone_does_not_satisfy_description_gate(self):
        issues = self._check(_good_lines(include_desc=False))
        self.assertIn("SCH-BX-10", _rules(issues))
        self.assertNotIn("SCH-BX-06", _rules(issues))

    def test_missing_title_errors(self):
        issues = self._check(_good_lines(include_title=False))
        self.assertIn("SCH-BX-06", _rules(issues))
        self.assertNotIn("SCH-BX-10", _rules(issues))

    def test_dangling_net_symbol_errors(self):
        issues = self._check(_good_lines(dangling=True))
        self.assertEqual(1, _rules(issues).count("SCH-NF-09"))

    def test_netport_facing_its_wire_errors(self):
        # rot=0 at the left of the wire makes the arrow point back onto the wire.
        issues = self._check(_good_lines(bad_port_rot=True))
        self.assertEqual(1, _rules(issues).count("SCH-NF-10"))
        self.assertEqual([], [r for s, r, _ in issues if s == "ERROR" and r != "SCH-NF-10"])

    def test_netport_away_from_wire_is_clean(self):
        self.assertEqual([], self._check(_good_lines()))

    def test_ground_widest_bar_must_not_point_into_wire(self):
        bad = self._check(_ground_orientation_lines(90))
        self.assertEqual(1, _rules(bad).count("SCH-NF-10"))
        good = self._check(_ground_orientation_lines(270))
        self.assertNotIn("SCH-NF-10", _rules(good))
        self.assertEqual([], good)

    def test_whole_ic_flat_fanout_warns(self):
        issues = self._check(_fanout_lines(16))
        self.assertEqual(1, _rules(issues).count("SCH-WR-05"))
        self.assertEqual([], [r for s, r, _ in issues if s == "ERROR"])

    def test_below_fanout_threshold_is_quiet(self):
        issues = self._check(_fanout_lines(14))
        self.assertNotIn("SCH-WR-05", _rules(issues))
        self.assertEqual([], [r for s, r, _ in issues if s == "ERROR"])

    def test_parallel_parts_with_separate_symbols_error(self):
        issues = self._check(_parallel_lines(shared_rails=False))
        wr11 = [m for _, r, m in issues if r == "SCH-WR-11"]
        self.assertEqual(1, len(wr11))
        self.assertIn("R1, R2", wr11[0])

    def test_parallel_parts_on_shared_rails_are_clean(self):
        issues = self._check(_parallel_lines(shared_rails=True))
        self.assertNotIn("SCH-WR-11", _rules(issues))
        self.assertEqual([], [r for s, r, _ in issues if s == "ERROR"])

    def test_visible_text_overlap_errors(self):
        issues = self._check(_overlap_lines())
        self.assertEqual(1, _rules(issues).count("SCH-LB-11"))

    def test_long_title_adjacent_note_is_not_a_false_overlap(self):
        issues = self._check(_long_title_adjacent_note_lines())
        self.assertNotIn("SCH-LB-11", _rules(issues))
        self.assertEqual([], [r for s, r, _ in issues if s == "ERROR"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
