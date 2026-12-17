import { getTimingTypeMeta } from "../../utils/formatters.js";

export function TimingBasisBadge({ stop, type }) {
  const meta = getTimingTypeMeta(type || stop);
  return (
    <span className={`timing-badge timing-${meta.tone}`} title={meta.description}>
      {meta.label}
    </span>
  );
}
