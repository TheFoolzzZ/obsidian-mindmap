/** Plugin-wide constants. Single source for identifiers used across modules. */

/** View type registered through `registerView`. */
export const VIEW_TYPE_NATIVE_MINDMAP = "native-mindmap-view";

/** Tag that opts a Markdown file into plugin rendering. */
export const TRIGGER_TAG = "mindmap";

/** Stable document target. Above this a non-blocking performance warning is shown. */
export const NODE_WARNING_THRESHOLD = 500;

/** Physical newlines are forbidden in stored labels; Shift+Enter uses `<br>`. */
export const LABEL_NEWLINE_PATTERN = /[\r\n]/;
