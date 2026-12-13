// Answers for a different artifact: used to prove a substituted record never
// authorizes the requested version.
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  process.stdout.write(JSON.stringify({
    ok: true,
    result: {
      workspace_id: '00000000-0000-4000-8000-000000000000',
      artifact_id: '11111111-1111-4111-8111-111111111111',
      verdict: 'pass'
    }
  }));
});
