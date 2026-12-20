import { getSubscriptionStatusMeta } from "../../utils/formatters.js";

export function SubscriptionBadge({ status, passengerEmail }) {
  const meta = getSubscriptionStatusMeta(status, passengerEmail);
  return (
    <span className={`badge tone-${meta.tone}`} title={meta.description}>
      <span className="badge-dot" aria-hidden="true" />
      {meta.label}
    </span>
  );
}
