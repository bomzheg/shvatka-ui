import {Component, ElementRef, EventEmitter, HostListener, Input, Output, ViewChild} from "@angular/core";
import {HintType} from "../domain/game.models";
import {CREATABLE_HINT_TYPES, HINT_TYPE_LABELS} from "./constructor.models";
import {MatIcon} from "@angular/material/icon";
import {HINT_TYPE_ICON} from "../ui/icons";

/**
 * "+ Подсказка" button that opens a menu of hint part types.
 * The type is chosen once, at creation time — existing hint parts
 * keep their type and cannot be switched.
 * The menu closes on a pick, on a click anywhere outside it and on Escape.
 */
@Component({
  selector: "app-hint-type-picker",
  standalone: true,
  imports: [MatIcon],
  templateUrl: "./hint-type-picker.component.html",
  styleUrl: "./hint-type-picker.component.scss",
})
export class HintTypePickerComponent {
  @Input() label = "+ Подсказка";
  @Output() picked = new EventEmitter<HintType>();

  @ViewChild("menu") menuRef: ElementRef<HTMLDetailsElement> | undefined;

  constructor(private readonly host: ElementRef<HTMLElement>) {}

  protected readonly allTypes = CREATABLE_HINT_TYPES;
  protected readonly typeLabels = HINT_TYPE_LABELS;
  protected readonly typeIcon = HINT_TYPE_ICON;

  pick(type: HintType) {
    this.picked.emit(type);
    this.close();
  }

  @HostListener("document:click", ["$event"])
  onDocumentClick(event: MouseEvent) {
    const target = event.target;
    if (target instanceof Node && this.host.nativeElement.contains(target)) {
      return;
    }
    this.close();
  }

  @HostListener("document:keydown.escape")
  onEscape() {
    this.close();
  }

  private close() {
    if (this.menuRef?.nativeElement.open) {
      this.menuRef.nativeElement.open = false;
    }
  }
}
