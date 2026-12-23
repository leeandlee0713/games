const memory = new Map();

/** 저장소가 막힌 브라우저에서도 창을 닫기 전까지는 이어할 수 있게, 기억에도 한 벌 둔다 */
export const store = {
  get(key) {
    try {
      const v = localStorage.getItem(key);
      if (v != null) return JSON.parse(v);
    } catch {
      // 막혀 있거나 깨진 값이면 기억에 둔 것을 쓴다
    }
    return memory.has(key) ? JSON.parse(memory.get(key)) : null;
  },
  set(key, value) {
    const v = JSON.stringify(value);
    memory.set(key, v);
    try {
      localStorage.setItem(key, v);
    } catch {
      // 이번 판만 기억한다
    }
  },
};
