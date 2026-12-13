// Echoes the environment the supervisor actually gave it. Used to prove the
// runner inherits no API token, database path or credential.
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({ ok: false, error: 'env_probe', detail: JSON.stringify(Object.keys(process.env).sort()) }));
});
