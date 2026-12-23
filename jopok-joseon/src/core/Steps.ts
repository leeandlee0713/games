/** 여러 걸음(yield)으로 나눈 일을 한 번에 끝까지 하고 결과를 돌려줌 */
export function finish<T>(job: Generator<unknown, T>): T {
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/** 정한 시간(ms)만큼만 이어서 함 — 다 끝났으면 true */
export function advance(job: Generator<unknown, unknown>, ms: number): boolean {
  const t0 = performance.now();
  do if (job.next().done) return true;
  while (performance.now() - t0 < ms);
  return false;
}
