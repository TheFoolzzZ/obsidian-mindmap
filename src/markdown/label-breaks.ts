/**
 * Visual line breaks in labels (Shift+Enter).
 *
 * Markdown list labels occupy one physical source line (markdown-contract
 * §2.2 / §6.2). A raw newline would split the item, so the editor stores
 * Shift+Enter as `<br>` on that same line and maps it back to `\n` in the
 * textarea. Display and measurement expand `<br>` the same way.
 */
const BR_PATTERN = /<br\s*\/?>/gi;

/** Source label → editor / layout text (`<br>` becomes a real newline). */
export function labelToEditor(raw: string): string {
  return raw.replace(BR_PATTERN, "\n");
}

/** Editor text → source label (newlines become `<br>`, still one physical line). */
export function editorToLabel(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n/g, "<br>");
}

/** Insert a newline at the caret and fire `input` so sizing listeners run. */
export function insertEditorNewline(editor: HTMLTextAreaElement): void {
  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? start;
  editor.value = `${editor.value.slice(0, start)}\n${editor.value.slice(end)}`;
  editor.selectionStart = editor.selectionEnd = start + 1;
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}
