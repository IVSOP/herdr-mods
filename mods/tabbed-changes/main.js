// Changes: a VS Code-style Source Control panel.
// One mod: the Source Control panel, diff dialog, discard confirmation and pane header.
import { View } from "gpui-kit";
import { props } from "herdr";
import { DiffDialog } from "./diff-dialog.js";
import { DiscardDialog } from "./discard-dialog.js";
import { ReviewPaneHeader } from "./pane-header.js";
import { Panel } from "./panel.js";

export default class ScmTabs extends View {
  init(_props, cx) {
    const role = props()?.role;
    this.part =
      role === "diff"
        ? new DiffDialog()
        : role === "discard"
          ? new DiscardDialog()
          : role === "pane-header"
            ? new ReviewPaneHeader()
            : new Panel();
    this.part.init(cx);
  }
  close() {
    this.part.close?.();
  }
  render(cx) {
    return this.part.render(cx);
  }
}
