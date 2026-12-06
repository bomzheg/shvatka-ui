import { Directive, DoCheck, ElementRef, NgZone, OnDestroy, OnInit, inject } from "@angular/core";
import { tokenizeKeys } from "./key-tokens";

/** Typed text of the input that the overlay mirrors; copied so the overlay
 *  lays its text out exactly where the input does. */
const MIRRORED_STYLES = [
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing",
  "textTransform", "textIndent", "lineHeight", "textAlign",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
] as const;

/**
 * Colours the text of a key input: the SH / СХ prefix grey, latin letters,
 * cyrillic letters and digits each in a colour of their own, so a cyrillic «А»
 * typed in place of a latin «A» is seen at once.
 *
 * The input stays the real control (ngModel, classes, focus, selection all
 * untouched): its own text is made transparent and a non-interactive overlay
 * with the coloured text is laid over it, following its size and scroll. The
 * colours are global styles (`.key-highlight-*` in styles.scss), because the
 * overlay is created here and carries no component's style scope.
 */
@Directive({
  selector: "input[appKeyHighlight]",
  standalone: true,
})
export class KeyHighlightDirective implements OnInit, DoCheck, OnDestroy {
  private readonly input: HTMLInputElement = inject(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly overlay = document.createElement("div");
  private readonly content = document.createElement("span");
  private renderedText: string | null = null;
  private frame = 0;
  private resizeObserver?: ResizeObserver;
  private readonly sync = () => this.scheduleLayout();

  ngOnInit(): void {
    this.overlay.className = "key-highlight-overlay";
    this.overlay.setAttribute("aria-hidden", "true");
    this.content.className = "key-highlight-content";
    this.overlay.appendChild(this.content);
    this.input.classList.add("key-highlight-input");
    this.input.insertAdjacentElement("afterend", this.overlay);

    // The overlay is positioned against the input's parent, so that it moves
    // with the input wherever the page around them reflows.
    const parent = this.input.parentElement;
    if (parent && getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }

    // Everything here is pure DOM work: keep it from waking change detection.
    this.zone.runOutsideAngular(() => {
      for (const type of ["input", "scroll", "keyup", "keydown", "select", "click", "focus", "blur"]) {
        this.input.addEventListener(type, this.sync);
      }
      window.addEventListener("resize", this.sync);
      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(this.sync);
        this.resizeObserver.observe(this.input);
        if (parent) this.resizeObserver.observe(parent);
      }
    });
    this.renderText();
    this.scheduleLayout();
  }

  /** ngModel writes the value outside any DOM event (and the key editors
   *  upper-case what was typed), so a change check is when to catch it. */
  ngDoCheck(): void {
    if (this.renderedText !== null && this.input.value !== this.renderedText) {
      this.renderText();
    }
    if (this.renderedText !== null) this.scheduleLayout();
  }

  ngOnDestroy(): void {
    for (const type of ["input", "scroll", "keyup", "keydown", "select", "click", "focus", "blur"]) {
      this.input.removeEventListener(type, this.sync);
    }
    window.removeEventListener("resize", this.sync);
    this.resizeObserver?.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.overlay.remove();
    this.input.classList.remove("key-highlight-input");
  }

  private renderText(): void {
    const text = this.input.value;
    this.renderedText = text;
    const nodes = tokenizeKeys(text).map(token => {
      const span = document.createElement("span");
      span.className = `key-highlight-${token.kind}`;
      span.textContent = token.text;
      return span;
    });
    this.content.replaceChildren(...nodes);
  }

  private scheduleLayout(): void {
    if (this.frame) return;
    this.zone.runOutsideAngular(() => {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.input.value !== this.renderedText) this.renderText();
        this.layout();
      });
    });
  }

  private layout(): void {
    const input = this.input;
    const style = this.overlay.style;
    const hidden = input.offsetParent === null;
    style.display = hidden ? "none" : "";
    if (hidden) return;
    const computed = getComputedStyle(input);
    for (const prop of MIRRORED_STYLES) {
      style[prop] = computed[prop];
    }
    style.left = `${input.offsetLeft}px`;
    style.top = `${input.offsetTop}px`;
    style.width = `${input.offsetWidth}px`;
    style.height = `${input.offsetHeight}px`;
    this.overlay.classList.toggle("key-highlight-disabled", input.disabled);
    this.content.style.transform = `translateX(${-input.scrollLeft}px)`;
  }
}
