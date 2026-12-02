import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";

// GitHub-style markdown preview. Block-level pieces (headings, code, quotes,
// tables, rules) are parsed here and drawn as styled elements; everything else
// (paragraphs, lists) is handed to the native TextView as markdown chunks.

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const splitRow = (line) => {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
};

export function parseBlocks(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let para = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "text", text: para.join("\n") });
    para = [];
  };
  // Front matter is metadata, not content.
  let i = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) i = end + 1;
  }
  for (; i < lines.length; i++) {
    const line = lines[i];
    const fenced = line.match(FENCE),
      heading = line.match(HEADING);
    if (fenced) {
      flush();
      const fence = fenced[1],
        body = [];
      i++;
      while (
        i < lines.length &&
        !(lines[i].trim().startsWith(fence) && lines[i].trim().replace(new RegExp(`^${fence[0]}+`), "") === "")
      )
        body.push(lines[i++]);
      blocks.push({ type: "code", lang: fenced[2], text: body.join("\n") });
    } else if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
    } else if (RULE.test(line) && !(para.length && /^\s*-+\s*$/.test(line))) {
      flush();
      blocks.push({ type: "rule" });
    } else if (/^ {0,3}>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) quote.push(lines[i++].replace(/^ {0,3}> ?/, ""));
      i--;
      blocks.push({ type: "quote", blocks: parseBlocks(quote.join("\n")) });
    } else if (
      line.includes("|") &&
      i + 1 < lines.length &&
      TABLE_SEP.test(lines[i + 1]) &&
      lines[i + 1].includes("-")
    ) {
      flush();
      const head = splitRow(line),
        align = splitRow(lines[i + 1]).map((c) =>
          c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left",
        ),
        rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(splitRow(lines[i++]));
      i--;
      blocks.push({ type: "table", head, align, rows });
    } else if (!line.trim()) {
      flush();
      blocks.push({ type: "gap" });
    } else para.push(line);
  }
  flush();
  // Merge text chunks separated only by blank lines so lists stay together.
  const out = [];
  for (const b of blocks) {
    if (b.type === "gap") {
      if (out.at(-1)?.type === "text") out.at(-1).pendingGap = true;
      continue;
    }
    const prev = out.at(-1);
    if (b.type === "text" && prev?.type === "text" && prev.pendingGap) {
      prev.text += "\n\n" + b.text;
      prev.pendingGap = false;
    } else out.push(b);
  }
  return out;
}

const SIZE = { 1: 28, 2: 22, 3: 18, 4: 15, 5: 14, 6: 13 };

export function renderMarkdown(id, text, t, opts = {}) {
  const font = opts.font_family;
  const noop = () => {};
  const inline = (key, md) => TextView.markdown(key, md).selectable(true).scrollable(false).on_link_click(noop);

  const draw = (blocks, scope, color) => {
    const children = [];
    blocks.forEach((b, idx) => {
      const key = `${scope}-${idx}`;
      const first = idx === 0;
      if (b.type === "text") {
        children.push(
          div()
            .w_full()
            .mb(16)
            .child(inline(`${key}-t`, b.text).w_full().text_size(14).line_height(1.6).text_color(color)),
        );
      } else if (b.type === "heading") {
        const h = b.level;
        const el = div()
          .w_full()
          .mt(first ? 0 : 12)
          .mb(16)
          .pb(h <= 2 ? 6 : 0)
          .child(
            inline(`${key}-h`, b.text)
              .w_full()
              .text_size(SIZE[h])
              .font_bold()
              .text_color(h === 6 ? t.muted : t.foreground),
          );
        if (h <= 2) el.border_b(1).border_color(t.border);
        children.push(el);
      } else if (b.type === "code") {
        const code = div()
          .w_full()
          .p(14)
          .rounded(6)
          .bg(t.raised)
          .border(1)
          .border_color(t.border)
          .overflow_x_scrollbar()
          .text_size(13)
          .line_height(1.5)
          .text_color(t.foreground);
        if (font) code.font_family(font);
        const lines = b.text.split("\n");
        code.child(
          v_flex().children(
            lines.map((l) =>
              div()
                .whitespace_nowrap()
                .min_h(19)
                .child(l || " "),
            ),
          ),
        );
        children.push(div().w_full().mb(16).child(code));
      } else if (b.type === "quote") {
        children.push(
          div()
            .w_full()
            .mb(16)
            .pl(16)
            .border_l(4)
            .border_color(t.border)
            .child(draw(b.blocks, `${key}-q`, t.muted)),
        );
      } else if (b.type === "rule") {
        children.push(div().w_full().h(4).my(24).rounded(2).bg(t.border));
      } else if (b.type === "table") {
        const cols = b.head.length;
        const cell = (content, c, r, header) => {
          const el = div()
            .flex_1()
            .min_w(80)
            .px(13)
            .py(6)
            .border_l(c === 0 ? 1 : 0)
            .border_r(1)
            .border_b(1)
            .border_color(t.border)
            .child(
              inline(`${key}-c${r}-${c}`, content ?? "")
                .w_full()
                .text_size(14)
                .text_color(t.foreground),
            );
          if (header) el.font_semibold();
          return el;
        };
        const row = (cells, r, header) => {
          const el = h_flex().w_full().items_stretch();
          if (header) el.bg(t.raised).border_t(1).border_color(t.border);
          else if (r % 2 === 1) el.bg(t.raised);
          for (let c = 0; c < cols; c++) el.child(cell(cells[c], c, r, header));
          return el;
        };
        children.push(
          div()
            .w_full()
            .mb(16)
            .overflow_x_scrollbar()
            .child(
              v_flex()
                .min_w_full()
                .child(row(b.head, -1, true))
                .children(b.rows.map((r, ri) => row(r, ri, false))),
            ),
        );
      }
    });
    return v_flex().w_full().children(children);
  };

  return v_flex()
    .id(id)
    .w_full()
    .max_w(900)
    .mx_auto()
    .child(draw(parseBlocks(text), id, t.foreground));
}
