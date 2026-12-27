// How a command went, in one line: what it is called, and what it says. Shows
// nothing before the first one, and while one runs.
export function ReportLine(props: {
  report: { readonly label: string; readonly text: string; readonly error: boolean } | null;
  /** The commands whose reports belong in this place. Left out: all of them. */
  of?: readonly { readonly label: string }[];
}) {
  const { report, of } = props;
  if (report === null || (of !== undefined && !of.some((command) => command.label === report.label))) {
    return null;
  }
  const { label, text, error } = report;
  return (
    <p className={error ? "report error" : "report"} data-tool-report={label} role="status">
      <strong>{label}</strong>
      {/* Some of what is said begins with the name itself. */}
      {text.startsWith(label) ? text.slice(label.length) : `: ${text}`}
    </p>
  );
}
