import { useSearchParams } from "react-router-dom";

export function useAcademicParams() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page"));
  function update(changes) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, String(value));
      else next.delete(name);
    }
    setParams(next);
  }
  return { params, page: Number.isSafeInteger(page) && page > 0 ? page : 1, update };
}
