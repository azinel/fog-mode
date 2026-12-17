export function StateNotice({ tone = "info", title, message, action }) {
  return (
    <div className={`notice-banner ${tone}`} role={tone === "error" ? "alert" : "status"}>
      <div>
        {title && <strong>{title}: </strong>}
        <span>{message}</span>
      </div>
      {action}
    </div>
  );
}
