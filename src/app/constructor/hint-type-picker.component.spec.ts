import {ComponentFixture, TestBed} from "@angular/core/testing";
import {provideHttpClient} from "@angular/common/http";
import {provideHttpClientTesting} from "@angular/common/http/testing";
import {MatIconRegistry} from "@angular/material/icon";
import {FakeMatIconRegistry} from "@angular/material/icon/testing";
import {HintTypePickerComponent} from "./hint-type-picker.component";

describe("HintTypePickerComponent", () => {
  let fixture: ComponentFixture<HintTypePickerComponent>;
  let details: HTMLDetailsElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HintTypePickerComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {provide: MatIconRegistry, useClass: FakeMatIconRegistry},
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(HintTypePickerComponent);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement);
    details = fixture.nativeElement.querySelector("details");
    details.open = true;
  });

  afterEach(() => fixture.nativeElement.remove());

  it("closes on a click outside", () => {
    document.body.click();
    expect(details.open).toBeFalse();
  });

  it("stays open on a click inside the menu", () => {
    (fixture.nativeElement.querySelector(".picker-menu") as HTMLElement).click();
    expect(details.open).toBeTrue();
  });

  it("closes on Escape", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape"}));
    expect(details.open).toBeFalse();
  });

  it("closes and emits on a pick", () => {
    const picked: unknown[] = [];
    fixture.componentInstance.picked.subscribe(t => picked.push(t));
    (fixture.nativeElement.querySelector(".picker-item") as HTMLElement).click();
    expect(picked.length).toBe(1);
    expect(details.open).toBeFalse();
  });
});
