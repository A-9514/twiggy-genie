import { runEvalSuite } from '../server/evaluator.ts';

async function main() {
  const report = await runEvalSuite();

  console.log('=== Twiggy Genie Eval Summary (40 intents) ===');
  console.log(`Run ID: ${report.run_id}`);
  console.log(`Timestamp: ${report.run_at}`);
  console.log(
    `Verified Passed: ${report.passed_count}/${report.total_intents} (${report.success_rate_pct}%) · Unverified: ${report.unverified_count} · Failed: ${report.failed_count}`
  );
  console.log(`Constraint violations: ${report.total_constraint_violations}`);
  if (Object.keys(report.violation_breakdown).length > 0) {
    console.log('Breakdown (failed + unverified):', JSON.stringify(report.violation_breakdown));
  }
  console.log(`Avg tool calls: ${report.avg_tool_calls}`);
  console.log(`Avg latency: ${report.avg_latency_ms}ms`);
  console.log(`Total duration: ${report.duration_ms}ms`);
  console.log(`Est. model cost: $${report.estimated_total_cost_usd.toFixed(4)} (${report.mode})`);

  const unverified = report.results.filter((r) => r.unverified);
  if (unverified.length > 0) {
    console.log('\nUnverified (cannot claim compliance without missing metadata):');
    for (const u of unverified) {
      const reasons = u.checks
        .filter((c) => c.status === 'unverified')
        .map((c) => `${c.label}: ${c.actual}`)
        .join(' | ');
      console.log(`  #${String(u.id).padStart(2, '0')} [${u.city}] "${u.text}" -> ${reasons}`);
    }
  }

  const failed = report.results.filter((r) => !r.passed && !r.unverified);
  if (failed.length > 0) {
    console.log('\nFailures:');
    for (const f of failed) {
      console.log(`  #${String(f.id).padStart(2, '0')} [${f.city}] "${f.text}" -> ${f.violations.join(' | ')}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
