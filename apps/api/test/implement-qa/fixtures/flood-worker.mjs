// Writes far more than the answer-size budget: used to prove the output cap.
process.stdout.write(JSON.stringify({ ok: false, error: 'flood', detail: 'x'.repeat(4 * 1024 * 1024) }));
