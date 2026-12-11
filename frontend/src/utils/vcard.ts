import type { DraftContact } from "@/types";

/** Serializes a contact or draft contact into a vCard 3.0 payload with RFC escaping. */
export function buildVCard(c: DraftContact): string {
  const esc = (v: string | null | undefined) =>
    (v || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, "\\$&");

  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${esc(c.person?.display_name || c.organization?.name || "Business Contact")}`,
    `ORG:${esc(c.organization?.name)}`,
    `TITLE:${esc(c.organization?.job_title)}`,
    ...(c.phones || []).map((p) => `TEL:${esc(p.normalized || p.raw)}`),
    ...(c.emails || []).map((e) => `EMAIL:${esc(e.value)}`),
    ...(c.websites || []).map((w) => `URL:${esc(w.normalized || w.raw)}`),
    ...(c.addresses || []).map((a) => `ADR:;;${esc((a.display_lines || []).join(", "))};;;;`),
    "END:VCARD",
  ].join("\r\n");
}

/** Triggers a browser download for a generated text/vCard file. */
export function downloadTextFile(content: string, filename: string, type = "text/vcard") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
