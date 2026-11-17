import { Injectable, inject } from '@angular/core';
import { httpsCallable } from 'firebase/functions';
import { FIREBASE_FUNCTIONS } from '../firebase/firebase.tokens';

export interface RetirementCycle { id: string; code: string; revision: number; }
export interface RetirementJob {
  jobId: string; planId: string; status: string; cursor: number; total: number;
  removed: number; slotReleased: boolean;
}
export interface RetirementPlan {
  planId: string; cycle: {id: string; code: string}; state: string;
  blockers: {code?: string; path?: string; reasons?: string[]; reason?: string; message?: string}[];
  counts?: Record<string, number>; copySha?: string; manifestSha?: string;
  job?: RetirementJob;
}
export interface RetirementRequest {
  action: 'list' | 'prepare' | 'recoverPreparation' | 'confirm' | 'status' | 'advance' | 'receipt';
  operationId?: string; planId?: string; expectedCursor?: number;
  cycleId?: string; cycleCode?: string; expectedRevision?: number;
  reason?: string; confirmed?: boolean;
}
export interface RetirementReply {
  plans?: RetirementPlan[]; cycles?: RetirementCycle[];
  pendingOperations?: {operationId: string; planId?: string; action: 'prepare' | 'recoverPreparation' | 'confirm' | 'advance'; state: 'UNKNOWN'}[];
  plan?: RetirementPlan; job?: RetirementJob;
  state?: 'UNKNOWN' | 'CONFIRMED' | 'REJECTED'; message?: string;
  result?: RetirementReply;
  receipt?: {state: 'UNKNOWN' | 'CONFIRMED' | 'REJECTED'; result?: RetirementReply; message?: string};
}

// Component-scoped: a reload queries the server; it cannot enqueue execution.
@Injectable()
export class CycleRetirementOperatorService {
  private readonly callable = httpsCallable<RetirementRequest, RetirementReply>(
    inject(FIREBASE_FUNCTIONS), 'c05RetirementOperator', {timeout: 60000},
  );
  async request(input: RetirementRequest): Promise<RetirementReply> {
    return (await this.callable(input)).data;
  }
}
