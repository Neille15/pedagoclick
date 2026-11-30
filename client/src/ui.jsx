export function Feedback({ state }) {
  if (state?.loading) return <p role="status">Loading…</p>;
  if (state?.error) return <p className="notice error" role="alert">{state.error.message}</p>;
  return null;
}

export function Pagination({ page, hasNext, onChange }) {
  return (
    <nav aria-label="Pagination" className="actions">
      <button disabled={page === 1} onClick={() => onChange(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button disabled={!hasNext} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  );
}

export function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function ErrorMessage({ error }) {
  return error ? <p className="notice error" role="alert">{error.message ?? error}</p> : null;
}
