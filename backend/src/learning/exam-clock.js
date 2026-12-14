export function runExamClock(server, settle) {
  function tick() {
    try {
      settle();
    } catch (error) {
      console.error('Exam settlement error', { code: error.code || error.name });
    }
  }
  const timer = setInterval(tick, 1000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
  tick();
}
