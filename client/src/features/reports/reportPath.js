export const reportPath = (studentNumber, yearId) =>
  `/students/${encodeURIComponent(studentNumber)}/report?yearId=${encodeURIComponent(yearId)}`;
