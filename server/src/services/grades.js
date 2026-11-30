const roundTwo = (value) => Math.round((value + 1e-10) * 100) / 100;

function percentage(items) {
  if (items.length === 0 || items.some((item) => item.score == null ||
      !Number.isFinite(Number(item.score)) || Number(item.score) < 0 ||
      Number(item.score) > item.max_score)) return null;

  const earned = items.reduce((sum, item) => sum + Number(item.score), 0);
  const possible = items.reduce((sum, item) => sum + item.max_score, 0);
  return (earned / possible) * 100;
}

export function calculateTermGrade(items, weights, examShares, year, transmutation) {
  const written = percentage(items.filter((item) => item.component_code === "WW"));
  const performance = percentage(items.filter((item) => item.component_code === "PT"));
  const examParts = examShares.map(({ exam_part_code: code, share_percent: share }) => ({
    score: percentage(items.filter((item) => item.component_code === "EX" && item.exam_part_code === code)),
    weight: Number(share) / 100,
  }));

  if (written === null || performance === null || examParts.length !== 3 ||
      examParts.some((part) => part.score === null) ||
      Math.abs(examParts.reduce((sum, part) => sum + part.weight, 0) - 1) > 1e-9) {
    return { initial: null, grade: null };
  }

  const exam = examParts.reduce((sum, part) => sum + part.score * part.weight, 0);
  const weighted = (written * Number(weights.written_work_weight) +
    performance * Number(weights.performance_task_weight) +
    exam * Number(weights.examination_weight)) / 100;
  const initial = roundTwo(weighted);

  if (year >= 2027) return { initial, grade: Math.round(weighted + 1e-10) };
  const range = transmutation.find((band) =>
    initial >= Number(band.initial_grade_from) && initial <= Number(band.initial_grade_to));
  return { initial, grade: range?.transmuted_grade ?? null };
}

export function finalGrade(terms) {
  if (terms.length !== 3 || terms.some((term) => term === null)) return null;
  return Math.round(terms.reduce((sum, term) => sum + term, 0) / terms.length);
}
