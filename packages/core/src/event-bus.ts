import type { HookHandler, HookName, HookPayloads, HookResult, RuntimeEvent } from './types.js';

interface HookSubscription {
  id: number;
  hook: HookName;
  priority: number;
  pluginName?: string;
  handler: (payload: unknown) => Promise<HookResult> | HookResult;
}

export type HookDispatchOutcome =
  | { blocked: false }
  | { blocked: true; reason: string; blockedBy?: string };

export type RuntimeEventListener = (event: RuntimeEvent) => void;

export class EventBus {
  private nextId = 1;
  private readonly hooks = new Map<HookName, HookSubscription[]>();
  private readonly globalListeners = new Set<RuntimeEventListener>();
  private readonly sessionListeners = new Map<string, Set<RuntimeEventListener>>();

  subscribeHook<K extends HookName>(
    hook: K,
    handler: HookHandler<K>,
    options?: { priority?: number; pluginName?: string }
  ): () => void {
    const sub: HookSubscription = {
      id: this.nextId++,
      hook,
      priority: options?.priority ?? 100,
      pluginName: options?.pluginName,
      handler: (payload: unknown) => handler(payload as HookPayloads[K]),
    };

    const list = this.hooks.get(hook) ?? [];
    list.push(sub);
    list.sort((a, b) => a.priority - b.priority || a.id - b.id);
    this.hooks.set(hook, list);

    return () => {
      const current = this.hooks.get(hook);
      if (!current) return;
      this.hooks.set(
        hook,
        current.filter((item) => item.id !== sub.id)
      );
    };
  }

  unsubscribePlugin(pluginName: string): void {
    for (const [hookName, list] of this.hooks.entries()) {
      this.hooks.set(
        hookName,
        list.filter((item) => item.pluginName !== pluginName)
      );
    }
  }

  async runHook<K extends HookName>(hook: K, payload: HookPayloads[K]): Promise<HookDispatchOutcome> {
    const list = [...(this.hooks.get(hook) ?? [])];
    for (const sub of list) {
      const outcome = await sub.handler(payload);
      if (outcome && outcome.block === true) {
        return {
          blocked: true,
          reason: outcome.reason || `Blocked by ${hook} hook`,
          blockedBy: sub.pluginName,
        };
      }
    }
    return { blocked: false };
  }

  onEvent(listener: RuntimeEventListener): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  onSessionEvent(sessionId: string, listener: RuntimeEventListener): () => void {
    const set = this.sessionListeners.get(sessionId) ?? new Set<RuntimeEventListener>();
    set.add(listener);
    this.sessionListeners.set(sessionId, set);
    return () => {
      const existing = this.sessionListeners.get(sessionId);
      if (!existing) return;
      existing.delete(listener);
      if (existing.size === 0) {
        this.sessionListeners.delete(sessionId);
      }
    };
  }

  emitEvent(event: RuntimeEvent): void {
    for (const listener of this.globalListeners) {
      listener(event);
    }
    const sessionSet = this.sessionListeners.get(event.sessionId);
    if (sessionSet) {
      for (const listener of sessionSet) {
        listener(event);
      }
    }
  }
}
