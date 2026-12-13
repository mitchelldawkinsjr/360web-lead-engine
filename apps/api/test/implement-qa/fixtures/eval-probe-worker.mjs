// Proves the supervisor starts workers with string code generation disabled.
let result;
try {
  eval('1 + 1');
  result = { ok: false, error: 'eval_allowed', detail: 'string code generation was not disabled' };
} catch (error) {
  result = { ok: false, error: 'eval_blocked', detail: error?.name ?? 'blocked' };
}
process.stdout.write(JSON.stringify(result));
