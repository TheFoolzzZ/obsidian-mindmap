import { PluginSettingTab, Setting, type App } from "obsidian";
import type NativeMindmapPlugin from "@/main";

/**
 * Settings UI. Default view mode and reduced-motion preference only; node
 * content and view state never appear here (design spec §5).
 */
export class MindmapSettingTab extends PluginSettingTab {
  private readonly mindmapPlugin: NativeMindmapPlugin;

  constructor(app: App, plugin: NativeMindmapPlugin) {
    super(app, plugin);
    this.mindmapPlugin = plugin;
  }

  /**
   * Declarative settings search (Obsidian ≥1.13). The two settings are
   * simple; an empty registry keeps older app versions unaffected.
   */
  getSettingDefinitions(): never[] {
    return [];
  }

  display(): void {
    this.containerEl.empty();

    new Setting(this.containerEl)
      .setName("Default view")
      .setDesc("Which mode opens first for a new mind map view.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ outline: "Outline", mindmap: "Mind map" })
          .setValue(this.mindmapPlugin.settings.defaultMode)
          .onChange(async (value) => {
            this.mindmapPlugin.settings.defaultMode =
              value === "mindmap" ? "mindmap" : "outline";
            await this.mindmapPlugin.saveSettings();
          }),
      );

    new Setting(this.containerEl)
      .setName("Reduce motion")
      .setDesc("Disable non-essential animations, overriding the workspace preference.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.mindmapPlugin.settings.reducedMotion)
          .onChange(async (value) => {
            this.mindmapPlugin.settings.reducedMotion = value;
            await this.mindmapPlugin.saveSettings();
          }),
      );
  }
}
