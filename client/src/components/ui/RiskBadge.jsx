import { getRiskMeta } from "../../utils/formatters.js";

export function RiskBadge({ risk }) {
  const meta = getRiskMeta(risk);
  return (
    <span className={`badge tone-${meta.tone}`}>
      <span className="badge-dot" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
