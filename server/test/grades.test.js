import assert from "node:assert/strict";
import test from "node:test";
import { calculateTermGrade, finalGrade, reportAverages } from "../src/services/grades.js";

const weights = { written_work_weight: 20, performance_task_weight: 50, examination_weight: 30 };
const shares = [
  { exam_part_code: "ST1", share_percent: 30 },
  { exam_part_code: "ST2", share_percent: 30 },
  { exam_part_code: "TE", share_percent: 40 },
];
const bands = [{ initial_grade_from: "70.00", initial_grade_to: "71.17", transmuted_grade: 75 }];
const items = [
  { component_code: "WW", score: "14.00", max_score: 20 },
  { component_code: "PT", score: "35.00", max_score: 50 },
  ...shares.map(({ exam_part_code }) => ({ component_code: "EX", exam_part_code, score: "7.00", max_score: 10 })),
];

test("the 2026–2027 boundary maps 70.00 to 75, and 2027–2028 reports 70 directly", () => {
  assert.deepEqual(calculateTermGrade(items, weights, shares, 2026, bands), { initial: 70, grade: 75 });
  assert.deepEqual(calculateTermGrade(items, weights, shares, 2027, bands), { initial: 70, grade: 70 });
});

test("exam shares are applied independently of the maximum points on the exams", () => {
  const example = items.map((item) => item.exam_part_code === "TE"
    ? { ...item, max_score: 100, score: "100.00" } : item);
  assert.deepEqual(calculateTermGrade(example, weights, shares, 2027, []), { initial: 73.6, grade: 74 });
});

test("blank, missing, or above-maximum scores do not silently produce a grade", () => {
  for (const incomplete of [
    items.slice(0, -1),
    [{ ...items[0], score: null }, ...items.slice(1)],
    [{ ...items[0], score: 21 }, ...items.slice(1)],
  ]) {
    assert.deepEqual(calculateTermGrade(incomplete, weights, shares, 2026, bands), { initial: null, grade: null });
  }
  assert.deepEqual(calculateTermGrade(items.map((item) => ({ ...item, score: 0 })), weights, shares, 2027, []),
    { initial: 0, grade: 0 });
});

test("final grade rounds the mean and remains blank with fewer than three term grades", () => {
  assert.equal(finalGrade([75, 80, 87]), 81);
  assert.equal(finalGrade([75, 80, null]), null);
  assert.equal(finalGrade([75, 80]), null);
});

test("provisional report average uses available numeric grades and weights each subject equally", () => {
  assert.deepEqual(reportAverages([
    { final: null, terms: [{ grade: 84 }, { grade: 86, open: true }, { grade: 65, upcoming: true }] },
    { final: null, terms: [{ grade: 91 }, { grade: null }] },
    { final: null, terms: [{ grade: null, descriptor: "A" }] },
  ]), { complete: false, average: null, provisionalAverage: 88 });
  assert.deepEqual(reportAverages([{ final: null, terms: [{ grade: 90, upcoming: true }] }]),
    { complete: false, average: null, provisionalAverage: null });
  assert.deepEqual(reportAverages([{ final: 80 }, { final: 85 }]),
    { complete: true, average: 83, provisionalAverage: null });
});
