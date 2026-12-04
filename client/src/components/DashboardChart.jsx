import { useState } from "react";
import { ChevronRight } from "lucide-react";
import Drawer from "./Drawer.jsx";
import { Pagination } from "./UiControls.jsx";
import { count, ratio } from "../lib/dashboardMetrics.js";

const completionPageSize = 12;

export default function DashboardChart({
  id,
  title,
  description,
  rows,
  empty,
  unit,
  paginate = false,
  tone = "",
}) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const start = (page - 1) * completionPageSize;
  const shown = paginate ? rows.slice(start, start + completionPageSize) : rows;

  return (
    <section className="panel stack analytics-chart" aria-labelledby={id} data-tone={tone}>
      <div>
        <h2 id={id}>{title}</h2>
        <p className="muted">{description}</p>
      </div>
      {rows.length === 0 ? (
        <p className="analytics-empty">{empty}</p>
      ) : (
        <ul>
          {shown.map((row) => {
            const { key, label, value, total, detail } = row;
            const share = total > 0 ? value / total : 0;
            return (
              <li key={key} className="analytics-chart-item">
                <button
                  type="button"
                  className="analytics-row"
                  aria-haspopup="dialog"
                  onClick={() => setSelected(row)}
                >
                  <span className="analytics-row-label">{label}</span>
                  <span className="analytics-row-count">
                    {total > 0 ? (
                      <>
                        {count.format(value)} / {count.format(total)}{" "}
                        <strong>{ratio(value, total)}</strong>
                      </>
                    ) : (
                      "No eligible records"
                    )}
                  </span>
                  {detail && <span className="analytics-row-detail">{detail}</span>}
                  <span aria-hidden="true" className="analytics-track">
                    <span style={{ width: `${share * 100}%` }} />
                  </span>
                  <ChevronRight className="analytics-row-arrow" size={17} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {paginate && rows.length > completionPageSize && (
        <Pagination
          page={page}
          hasNext={start + completionPageSize < rows.length}
          onChange={setPage}
        />
      )}
      {selected && (
        <Drawer title={selected.label} onClose={() => setSelected(null)}>
          <div className="stack">
            <h3 className="font-semibold">{title}</h3>
            <p className="muted">{description}</p>
            <dl className="analytics-detail">
              <div>
                <dt>Count</dt>
                <dd>
                  {count.format(selected.value)} {unit}
                </dd>
              </div>
              {selected.detail && (
                <div>
                  <dt>Also recorded</dt>
                  <dd>{selected.detail}</dd>
                </div>
              )}
              <div>
                <dt>Eligible records</dt>
                <dd>{count.format(selected.total)}</dd>
              </div>
              <div>
                <dt>Share</dt>
                <dd>{ratio(selected.value, selected.total)}</dd>
              </div>
            </dl>
          </div>
        </Drawer>
      )}
    </section>
  );
}
