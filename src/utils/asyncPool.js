/**
 * Runs iteratorFn over `array` with at most `poolLimit` calls in flight at once.
 * Used to parallelize the chunked "does this ID already exist" lookup queries -
 * running 1.5M ids through ~750 sequential SELECT ... IN (...) queries one at a time
 * would be far slower than a handful of connections working through them together.
 */
async function asyncPool(poolLimit, array, iteratorFn) {
  const results = [];
  const executing = new Set();

  for (const item of array) {
    const p = Promise.resolve().then(() => iteratorFn(item));
    results.push(p);
    executing.add(p);
    const clear = () => executing.delete(p);
    p.then(clear, clear);
    if (executing.size >= poolLimit) {
      await Promise.race(executing);
    }
  }

  return Promise.all(results);
}

module.exports = asyncPool;
