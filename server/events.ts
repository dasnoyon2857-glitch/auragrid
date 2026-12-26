import { EventEmitter } from 'node:events';

export interface ServerEvent {
  type:
    | 'snapshot:update'
    | 'browser:frame'
    | 'browser:state'
    | 'browser:filechooser'
    | 'meta:flow'
    | 'order:new'
    | 'key:issued';
  payload: unknown;
}

class WorkspaceEventBus extends EventEmitter {
  private snapshotTimer: NodeJS.Timeout | null = null;
  private latestSnapshotPayload: unknown = {};

  emitEvent(event: ServerEvent) {
    if (event.type === 'snapshot:update') {
      this.latestSnapshotPayload = event.payload;
      if (!this.snapshotTimer) {
        this.snapshotTimer = setTimeout(() => {
          this.snapshotTimer = null;
          this.emit('event', {
            type: 'snapshot:update',
            payload: this.latestSnapshotPayload,
          } satisfies ServerEvent);
        }, 250);
      }
      return;
    }
    this.emit('event', event);
  }
}

export const eventBus = new WorkspaceEventBus();
eventBus.setMaxListeners(100);
