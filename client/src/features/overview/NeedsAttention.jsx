import { ArrowRight, ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { attentionPath } from "./attention.js";

export default function NeedsAttention({ data, groups }) {
  return (
    <section className="panel stack" aria-labelledby="needs-attention-title">
      <h2 id="needs-attention-title">Needs attention</h2>
      <div className="space-y-2">
        {groups
          .filter((group) => group.available)
          .map((group) => (
            <details className="attention-group" key={group.id}>
              <summary>
                <span>{group.label}</span>
                <span className={`status-badge${group.missing ? " attention" : ""}`}>
                  {group.missing.toLocaleString()} missing
                </span>
                <ChevronDown size={17} className="attention-chevron" aria-hidden="true" />
              </summary>
              <div className="attention-summary stack">
                {group.entries.length ? (
                  <ul className="overview-queue">
                    {Array.from(
                      Map.groupBy(group.entries, (item) => item.row.sectionId),
                      ([id, entries]) => (
                        <li key={id}>
                          <Link to={attentionPath(group.id, data, id)}>
                            <strong>
                              {entries[0].row.grade} · {entries[0].row.section}
                            </strong>
                            <span className="muted">
                              {entries
                                .reduce((total, item) => total + item.missing, 0)
                                .toLocaleString()}{" "}
                              missing
                            </span>
                          </Link>
                        </li>
                      ),
                    )}
                  </ul>
                ) : (
                  <p className="muted">No missing scores for this assessment type.</p>
                )}
                <Link className="button" to={attentionPath(group.id, data)}>
                  View {group.label.toLowerCase()} <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </details>
          ))}
      </div>
    </section>
  );
}
