// Runnable entry point for the M5 cost and revenue report.
//
// It is the shared API app plus this workstream's routes, so the report can
// be exercised end to end (real HTTP edge, real SQLite store) without editing
// the shared entry point. The wiring stream can either call
// registerCostReportingRoutes() from apps/api/src/server.mjs or run this:
//
//   DATABASE_PATH=data/reporting-demo.sqlite node apps/api/src/implement-cost/server.mjs
//
// Nothing here sends email, charges money, changes an order or touches an
// external account.

import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.mjs';
import { createApp } from '../server.mjs';
import { registerCostReportingRoutes } from './routes.mjs';

export function createCostReportingApp(config = loadConfig()) {
  const app = createApp(config);
  registerCostReportingRoutes(app.router, { db: app.db, config });
  return app;
}

export function main() {
  const app = createCostReportingApp();
  app.listen().then(
    (address) => {
      console.log(`cost reporting api listening on http://${address.address}:${address.port}`);
      console.log('records: POST /v1/reports/{generation-costs,outreach-costs,support-time,refunds,recurring-attachments,assumption-sets}');
      console.log('report: GET /v1/reports/economics?period_from=<instant>&period_to=<instant>');
    },
    (error) => {
      console.error('cost reporting api failed to start:', error.message);
      process.exitCode = 1;
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
