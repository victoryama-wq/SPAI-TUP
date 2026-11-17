import { AfterViewInit, Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

export interface MoodleLoadOption {
  refId: string; operationId: string; actorId: string; preparedAt: string;
  templateId: string; templateCourse: string; name: string;
  catalogVersionId: string | null; catalogOrigin: 'LOTE' | 'LEGADO';
}
export interface MoodleLoadRow { id: string; revision: number; label: string; options: MoodleLoadOption[]; }
export interface MoodleLoadChoice { id: string; templateExportRef: string; unknownReason?: string; }

@Component({
  selector: 'spai-moodle-load-declaration',
  imports: [FormsModule],
  templateUrl: './moodle-load-declaration.component.html',
  styleUrl: './moodle-load-declaration.component.css',
})
export class MoodleLoadDeclarationComponent implements AfterViewInit {
  @Input({ required: true }) rows: MoodleLoadRow[] = [];
  @Input() busy = false;
  @Output() readonly cancel = new EventEmitter<void>();
  @Output() readonly confirm = new EventEmitter<MoodleLoadChoice[]>();
  @ViewChild('dialog') dialog?: ElementRef<HTMLDialogElement>;
  selections: Record<string, string> = {};
  reasons: Record<string, string> = {};

  ngAfterViewInit(): void { const dialog = this.dialog?.nativeElement; if (dialog && !dialog.open) dialog.showModal(); }
  canConfirm(): boolean {
    return this.rows.length > 0 && this.rows.every(row => {
      const unknown = !row.options.length || this.selections[row.id] === 'SIN_REFERENCIA';
      return unknown ? (this.reasons[row.id] ?? '').trim().length >= 8 && (this.reasons[row.id] ?? '').trim().length <= 500
        : row.options.some(option => option.refId === this.selections[row.id]);
    });
  }
  submit(): void {
    if (this.busy || !this.canConfirm()) return;
    this.confirm.emit(this.rows.map(row => !row.options.length || this.selections[row.id] === 'SIN_REFERENCIA'
      ? { id: row.id, templateExportRef: 'SIN_REFERENCIA', unknownReason: this.reasons[row.id].trim() }
      : { id: row.id, templateExportRef: this.selections[row.id] }));
  }
  close(event?: Event): void { event?.preventDefault(); if (!this.busy) this.cancel.emit(); }
}
