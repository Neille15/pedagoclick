export const componentNames = {
  WW: "Written or oral work",
  PT: "Performance tasks",
  QA: "Quarterly assessments",
  EX: "Examinations",
};
export const dateTime = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});

export const count = new Intl.NumberFormat("en-PH");
const percent = new Intl.NumberFormat("en-PH", { style: "percent", maximumFractionDigits: 1 });

export function ratio(value, total) {
  return total > 0 ? percent.format(value / total) : "—";
}

export function sumChartRows(rows) {
  return rows.reduce(
    (sum, row) => ({
      value: sum.value + Number(row.value),
      total: sum.total + Number(row.total),
    }),
    { value: 0, total: 0 },
  );
}
