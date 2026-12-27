// @vitest-environment jsdom
// The line that says how a command went: the command's name once, then the rest.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ReportLine } from "../src/shared/ui/ReportLine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function drawn(report: Parameters<typeof ReportLine>[0]["report"]): HTMLElement {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<ReportLine report={report} />));
  return host;
}

describe("the report line", () => {
  it.each([
    ["Offset", "moved 8 vertices", "Offset: moved 8 vertices"],
    ["Weld", "Weld: merged 4 vertices", "Weld: merged 4 vertices"],
    ["Auto repair", "Auto repair (3D Print, one undo step): 2 holes → none", "Auto repair (3D Print, one undo step): 2 holes → none"],
  ])("names the command once: %s", (label, text, line) => {
    const host = drawn({ label, text, error: false });
    expect(host.textContent).toBe(line);
    expect(host.querySelector("strong")?.textContent).toBe(label);
    expect(host.querySelector("[data-tool-report]")).toMatchObject({ className: "report", role: "status" });
  });

  it("stands out when the command failed", () => {
    const host = drawn({ label: "Weld", text: "no room", error: true });
    expect(host.textContent).toBe("Weld: no room");
    expect(host.querySelector("[data-tool-report=Weld]")?.className).toBe("report error");
  });

  it("is not there without a report", () => {
    expect(drawn(null).childElementCount).toBe(0);
  });
});
