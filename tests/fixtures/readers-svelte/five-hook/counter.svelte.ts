export function useCounter(start: number, step: () => number) {
  let count = $state(start);
  const double = $derived(count * 2);
  function add() {
    count += step();
  }
  return {
    get count() { return count; },
    get double() { return double; },
    add,
    reset: () => { count = start; },
  };
}
