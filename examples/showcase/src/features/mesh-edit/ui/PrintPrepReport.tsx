// How the last run of a print-prep section went, in one line.
export function PrintPrepReport(props: { label: string; report: { text: string; error: boolean } | null }) {
  const { label, report } = props;
  return report === null ? null : (
    <p className={report.error ? "report error" : "report"} data-modeling-print-prep-report>
      <strong>{label}:</strong> {report.text}
    </p>
  );
}
