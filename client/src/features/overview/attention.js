export const ATTENTION_ROUTE = "/overview/needs-attention/:category";

const categories = [
  { id: "written-works", label: "Written works", codes: ["WW"] },
  { id: "performance-tasks", label: "Performance tasks", codes: ["PT"] },
  { id: "summative-tests", label: "Summative tests", codes: ["EX:ST1", "EX:ST2"] },
  { id: "term-examination", label: "Term examination", codes: ["EX:TE"] },
  { id: "quarterly-assessments", label: "Quarterly assessments", codes: ["QA"], optional: true },
];

export function getAttentionGroups(classes) {
  const itemsByCode = Map.groupBy(
    classes.flatMap((row) =>
      row.assessments.map((item) => ({ ...item, row, missing: item.total - item.entered })),
    ),
    (item) =>
      item.exam_part_code ? `${item.component_code}:${item.exam_part_code}` : item.component_code,
  );

  return categories.map((category) => {
    const items = category.codes.flatMap((code) => itemsByCode.get(code) ?? []);
    const entries = items
      .filter((item) => item.missing > 0)
      .sort((a, b) => b.missing - a.missing || a.id - b.id);
    return {
      ...category,
      available: !category.optional || items.length > 0,
      entries,
      missing: entries.reduce((total, item) => total + item.missing, 0),
    };
  });
}

export function overviewQuery(data) {
  const query = new URLSearchParams();
  if (data.yearId) query.set("yearId", data.yearId);
  if (data.periodId) query.set("periodId", data.periodId);
  return query;
}

export function attentionPath(category, data, sectionId) {
  const query = overviewQuery(data);
  if (sectionId) query.set("sectionId", sectionId);
  return { pathname: `/overview/needs-attention/${category}`, search: query.toString() };
}

export function missingGradebookPath(item, data) {
  const query = new URLSearchParams({
    yearId: data.yearId,
    termId: data.periodId,
    itemId: item.id,
    status: "missing",
  });
  if (!data.years.find((year) => year.id === data.yearId)?.is_current) {
    query.set("view", "archive");
  }
  return { pathname: `/classes/${item.row.id}`, search: query.toString() };
}
