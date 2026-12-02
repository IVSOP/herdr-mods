{
  better-file-preview.setup =
    "Open a file from Better Files to preview it. Layouts and commands can open this mod with an absolute file path in its path prop.";
  better-files = {
    companions = [ "better-file-preview" ];
    overlay = { width = 0.85; height = 0.85; };
  };
  custom-tabs.setup =
    "Use Custom Tabs as the tab bar in a personal layout. Duplicate a layout and set the tabs block's content.mod to custom-tabs.";
  focus-to-hover.setup =
    "Use Focus to hover as a pane header in a personal layout. Set pane.header.content.mod to focus-to-hover.";
  personal-workspace-chrome = {
    companions = [ "mods-manager" ];
    setup = "Use Personal Workspace Chrome in your layout's sidebar header or footer. Set content.mod to personal-workspace-chrome and set the footer prop to true for the footer.";
  };
  session-bar.overlay = { width = 0.9; height = 140; };
  markdown-notes.overlay = { width = 0.85; height = 0.85; };
  tabbed-changes.overlay = { width = 0.85; height = 0.85; };
}
