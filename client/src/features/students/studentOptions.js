export const ARCHIVE_LABELS = {
  transfer_out: "Transferred out",
  dropout: "Dropped out",
  unspecified: "Reason not recorded",
  graduated: "Graduated",
};
export const ARCHIVE_TYPES = Object.entries(ARCHIVE_LABELS).map(([id, label]) => ({
  id,
  label,
}));
export const GRADE_OPTIONS = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  label: `Grade ${i + 1}`,
}));
export const INITIAL_STUDENT_FILTERS = {
  yearId: "",
  grade: "",
  sectionId: "",
  exitType: "",
  search: "",
};
export const formatStudentName = (student) => `${student.first_name} ${student.last_name}`;
export const isSameId = (a, b) => String(a) === String(b);

export function getSectionOptions(sections, yearId, grade, excluded) {
  return sections
    .filter(
      (section) =>
        (!yearId || isSameId(yearId, section.school_year_id)) &&
        (!grade || isSameId(grade, section.grade_number)) &&
        !isSameId(excluded, section.section_id),
    )
    .filter(
      (section, index, list) =>
        list.findIndex((item) => item.section_id === section.section_id) ===
        index,
    )
    .map((section) => ({
      id: section.section_id,
      label: section.section_name,
    }));
}
