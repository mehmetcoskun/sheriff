// Runs at most `size` tasks at a time and starts the rest in the order they came: a freed place goes straight to the first one waiting, so a task arriving meanwhile cannot take it.
export function limiter(size: number): <Result>(task: () => Promise<Result>) => Promise<Result> {
  let running = 0;
  const waiting: (() => void)[] = [];
  const release = (): void => {
    const next = waiting.shift();
    // The place passes on as it is: the count stays, the waiting task runs in it.
    if (next) next();
    else running -= 1;
  };
  const run = async <Result>(task: () => Promise<Result>): Promise<Result> => {
    try {
      return await task();
    } finally {
      release();
    }
  };
  return (task) => {
    if (running < size && waiting.length === 0) {
      running += 1;
      return run(task);
    }
    return new Promise<void>((resolve) => waiting.push(resolve)).then(() => run(task));
  };
}
