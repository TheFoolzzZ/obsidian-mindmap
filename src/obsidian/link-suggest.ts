/**
 * Wiki-link suggestions for the inline label editor (FR-010, spec §8.4).
 *
 * Uses `AbstractInputSuggest<TFile>` over the vault's Markdown files. The
 * renderer's editor input drives it; selection inserts native `[[wiki]]`
 * syntax into the raw label.
 */
import { AbstractInputSuggest, type App, type TFile } from "obsidian";

export class LinkSuggest extends AbstractInputSuggest<TFile> {
  private appAccessor: App;
  private inputElement: HTMLInputElement | HTMLTextAreaElement;

  constructor(app: App, inputEl: HTMLInputElement | HTMLTextAreaElement) {
    super(app, inputEl as unknown as HTMLInputElement);
    this.appAccessor = app;
    this.inputElement = inputEl;
  }

  getSuggestions(query: string): TFile[] {
    const needle = query.toLowerCase();
    const files: TFile[] = [];
    for (const file of this.appAccessor.vault.getMarkdownFiles()) {
      const basename = file.basename.toLowerCase();
      if (basename.includes(needle)) files.push(file);
      if (files.length >= 50) break;
    }
    return files;
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.createDiv({ cls: "nmm-suggest-title", text: file.basename });
    el.createDiv({ cls: "nmm-suggest-path", text: file.parent?.name ?? "" });
  }

  selectSuggestion(file: TFile): void {
    const input = this.inputElement;
    const value = input.value;
    // Replace the trailing partial link text after the last "[[".
    const open = value.lastIndexOf("[[");
    if (open >= 0) {
      const closed = value.indexOf("]]", open);
      const end = closed >= 0 ? closed + 2 : value.length;
      const next = `${value.slice(0, open)}[[${file.basename}]]${value.slice(end)}`;
      input.value = next;
      const caret = open + file.basename.length + 4;
      input.setSelectionRange(caret, caret);
    }
    input.focus();
    this.close();
  }
}
