import { EventEmitter } from 'node:events';

export interface VerificationProgressEvent {
  batchId: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  totalCount: number;
  processedCount: number;
  verifiedValidCount: number;
  riskyCount: number;
  invalidCount: number;
  lastError?: string | null;
}

class AutopilotEventBus extends EventEmitter {}

export const autopilotEvents = new AutopilotEventBus();

export function emitVerificationProgress(payload: VerificationProgressEvent): void {
  autopilotEvents.emit('verification:progress', payload);
}
