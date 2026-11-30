export class CodeAppError extends Error {
  constructor(message: string, readonly code: string) { super(message); this.name = 'CodeAppError'; }
}

/** Instance ownership only. Query-condition races belong to the requesting module. */
export function createLifetime() {
  let active = true;
  let generation = 0;
  function assertActive() {
    if (!active) throw new DOMException('应用已关闭', 'AbortError');
  }
  return {
    activate() { active = true; },
    deactivate() { active = false; generation += 1; },
    assertActive,
    async run<T>(operation: (() => Promise<T>) | undefined, name: string): Promise<T> {
      assertActive();
      if (!operation) throw new CodeAppError('当前应用未提供此能力：' + name, 'CODE_APP_CAPABILITY_UNAVAILABLE');
      const owner = generation;
      try {
        const result = await operation();
        assertActive();
        if (owner !== generation) throw new DOMException('请求已失效', 'AbortError');
        return result;
      } catch (error) {
        if (!active || owner !== generation) throw new DOMException('请求已失效', 'AbortError');
        throw error;
      }
    },
  };
}
export type Lifetime = ReturnType<typeof createLifetime>;
