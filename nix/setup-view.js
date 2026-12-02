import { div } from "gpui-kit";
import { props, theme } from "herdr";
import Mod from "./herdr-component.js";
import { title, instructions } from "./herdr-setup.js";

export * from "./herdr-component.js";

export default class ModWithSetup extends Mod {
  init(...args) {
    this.showSetup = props()?.showModSetup === true;
    if (!this.showSetup) super.init?.(...args);
  }

  render(cx) {
    if (!this.showSetup) return super.render(cx);
    const colors = theme();
    return div()
      .size_full()
      .overflow_y_scrollbar()
      .p(20)
      .bg(colors.background)
      .text_color(colors.foreground)
      .whitespace_normal()
      .child(div().pb(10).font_semibold().child(title))
      .child(div().child(instructions));
  }

  close(...args) {
    if (!this.showSetup) return super.close?.(...args);
  }
}
