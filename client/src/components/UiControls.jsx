import { useId } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Link } from "react-router-dom";

export function LoadingStatus({ children = "Loading results…" }) {
  return (
    <div className="loading-status" role="status">
      <span className="loading-spinner" aria-hidden="true" />
      {children}
    </div>
  );
}

export function Feedback({ state, loadingMessage }) {
  if (state?.loading) return <LoadingStatus>{loadingMessage}</LoadingStatus>;
  if (state?.error)
    return (
      <p className="notice error" role="alert">
        {state.error.message}
      </p>
    );
  return null;
}

export function BackLink({ to, children }) {
  return (
    <Link className="button back-button" to={to}>
      <ArrowLeft size={18} aria-hidden="true" />
      {children}
    </Link>
  );
}

export function Pagination({ page, hasNext, onChange }) {
  return (
    <nav aria-label="Pagination" className="actions">
      <button disabled={page === 1} onClick={() => onChange(page - 1)}>
        Previous
      </button>
      <span>Page {page}</span>
      <button disabled={!hasNext} onClick={() => onChange(page + 1)}>
        Next
      </button>
    </nav>
  );
}

export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function SearchField({ label, ...inputProps }) {
  return (
    <Field label={label}>
      <span className="filter-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" {...inputProps} />
      </span>
    </Field>
  );
}

export function ErrorMessage({ error }) {
  return error ? (
    <p className="notice error" role="alert">
      {error.message ?? error}
    </p>
  ) : null;
}

export function Filter({ label, value, options, onChange, placeholder, required, disabled }) {
  const id = useId();
  return (
    <div className="field">
      <label className="mb-1 block" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        required={required}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
