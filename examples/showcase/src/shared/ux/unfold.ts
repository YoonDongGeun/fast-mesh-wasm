/** Unfolds a part of a panel and leads there: for commands that are about it. */
export function unfold(part: HTMLDetailsElement | null): void {
  if (part !== null) {
    part.open = true;
    part.scrollIntoView({ block: "nearest" });
    part.querySelector("summary")?.focus();
  }
}
