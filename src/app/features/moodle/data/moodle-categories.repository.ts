import { inject, Injectable } from '@angular/core';
import { orderBy } from 'firebase/firestore';
import { FirestoreRepository } from '../../../core/data/firestore.repository';
import { FIREBASE_DB } from '../../../core/firebase/firebase.tokens';
import { R05CategoryOperationsService } from '../../../core/data/r05-category-operations.service';

export type MoodleCatalogStatus = 'Activo' | 'Inactivo';

export interface MoodleCategory {
  id: string;
  categoryNumber: string;
  programCode: string;
  programName: string;
  status: MoodleCatalogStatus;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertMoodleCategoryPayload {
  categoryNumber: string;
  programCode: string;
  programName: string;
  status: MoodleCatalogStatus;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
}

export const MOODLE_CATEGORIES_COLLECTION = 'moodle_categorias';

@Injectable({ providedIn: 'root' })
export class MoodleCategoriesRepository extends FirestoreRepository<MoodleCategory> {
  private readonly operations = inject(R05CategoryOperationsService);
  readonly categories = this.items;
  readonly categoriesReadError = this.readError;

  constructor() {
    super(inject(FIREBASE_DB), MOODLE_CATEGORIES_COLLECTION, orderBy('programCode', 'asc'));
  }

  upsertCategory(payload: UpsertMoodleCategoryPayload, id?: string | null): Promise<void> {
    return this.operations.execute('save',this.saveCommand(payload,id));
  }

  validateCategory(payload: UpsertMoodleCategoryPayload): Promise<void> {
    return this.operations.validate(this.saveCommand(payload));
  }

  categoryImportCommand(payload: UpsertMoodleCategoryPayload): Record<string, unknown> {
    return this.saveCommand(payload);
  }

  private saveCommand(payload: UpsertMoodleCategoryPayload, id?: string | null): Record<string, unknown> {
    const categoryNumber = payload.categoryNumber.trim();
    const programCode = payload.programCode.trim().toUpperCase();
    const existingCategory = this.categories().find((category) =>
      category.categoryNumber.trim() === categoryNumber
      && category.programCode.trim().toUpperCase() === programCode
    );
    const documentId = id || existingCategory?.id || this.normalizeCategoryId(categoryNumber, programCode);
    const currentCategory = this.categories().find((category) => category.id === documentId);

    if(id && !currentCategory) throw new Error('La categoría ya no está disponible. Actualiza la vista.');
    return { ...(currentCategory ? {id:currentCategory.id,expectedUpdatedAt:currentCategory.updatedAt} : {}),
      categoryNumber, programCode, programName:this.normalizeName(payload.programName), status:payload.status };
  }

  deleteCategory(category: MoodleCategory): Promise<void> {
    return this.operations.execute('delete',{id:category.id,expectedUpdatedAt:category.updatedAt});
  }

  normalizeCategoryId(categoryNumber: string, programCode: string): string {
    return `${categoryNumber}-${programCode}`.trim().replace(/\s+/g, '-').toLowerCase();
  }

  private normalizeName(value: string): string {
    return value.trim().replace(/\s+/g, ' ');
  }
}
