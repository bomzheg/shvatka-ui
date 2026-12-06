import {Component, EventEmitter, Input, Output} from "@angular/core";

export interface TabBarItem<T extends string = string> {
  id: T;
  label: string;
  /** How many things on the tab need attention; a badge when above zero. */
  alerts?: number;
}

/**
 * A row of pill tabs. It only shows which tab is selected and reports a
 * click; the page that owns it shows the panels, each with the id
 * `{idPrefix}-{tab.id}`.
 */
@Component({
  selector: "app-tab-bar",
  standalone: true,
  template: `
    <nav class="tab-bar" role="tablist" [attr.aria-label]="label">
      @for (tab of tabs; track tab.id) {
        <button type="button" role="tab" class="tab"
                [attr.id]="idPrefix + '-' + tab.id + '-button'"
                [attr.aria-controls]="idPrefix + '-' + tab.id"
                [class.active]="active === tab.id"
                [attr.aria-selected]="active === tab.id"
                (click)="selected.emit(tab.id)">
          {{ tab.label }}
          @if (tab.alerts) {
            <span class="tab-alert" [attr.aria-label]="'требуют внимания: ' + tab.alerts">{{ tab.alerts }}</span>
          }
        </button>
      }
    </nav>
  `,
  styleUrl: "./tab-bar.component.scss",
})
export class TabBarComponent {
  @Input({required: true}) tabs: TabBarItem[] = [];
  @Input({required: true}) active = "";
  @Input({required: true}) idPrefix = "";
  /** What the tabs switch between, for screen readers. */
  @Input() label = "";
  @Output() selected = new EventEmitter<string>();
}
