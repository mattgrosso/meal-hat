// Run one job on the live scan Lambda (perishable-vision) from the laptop,
// the way the API does: put the input in the jobs bucket, invoke the function
// with the job id, read the result back. For scripts that replay or apply a
// reading by hand; the app itself goes through the API. One model read each.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const run = promisify(execFile);
const AWS = `${homedir()}/aws-cli/aws`;
const BUCKET = 'perishable-scan-jobs-298682183644';
const aws = (...a) => run(AWS, [...a, '--profile', 'personal', '--region', 'us-east-1'], { maxBuffer: 64 * 1024 * 1024 });

export async function runLambdaJob (input) {
  const jobId = randomUUID();
  const dir = mkdtempSync(`${tmpdir()}/meal-hat-job-`);
  writeFileSync(`${dir}/input.json`, JSON.stringify(input));
  writeFileSync(`${dir}/job.json`, JSON.stringify({ status: 'pending', household: 'script', startedAt: Date.now() }));
  await aws('s3', 'cp', `${dir}/input.json`, `s3://${BUCKET}/jobs/${jobId}-input.json`, '--only-show-errors');
  await aws('s3', 'cp', `${dir}/job.json`, `s3://${BUCKET}/jobs/${jobId}.json`, '--only-show-errors');
  const started = Date.now();
  await aws('lambda', 'invoke', '--function-name', 'perishable-vision', '--cli-binary-format', 'raw-in-base64-out', '--cli-read-timeout', '0', '--payload', JSON.stringify({ jobId }), `${dir}/out.json`);
  await aws('s3', 'cp', `s3://${BUCKET}/jobs/${jobId}.json`, `${dir}/result.json`, '--only-show-errors');
  const job = JSON.parse(readFileSync(`${dir}/result.json`, 'utf8'));
  const seconds = Math.round((Date.now() - started) / 1000);
  if (job.status !== 'done') throw new Error(`the job ${job.status} after ${seconds}s: ${job.error || ''}`);
  return { result: job.result, seconds };
}

const PROJECT = 'meal-hat';
export const HAT = 'mattgrosso-gmail-com';
export async function dbGet (path, extra = []) {
  const { stdout } = await run('firebase', ['database:get', path, '--project', PROJECT, ...extra], { maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout || 'null');
}
export async function dbUpdate (path, value) {
  const dir = mkdtempSync(`${tmpdir()}/meal-hat-db-`);
  writeFileSync(`${dir}/value.json`, JSON.stringify(value));
  await run('firebase', ['database:update', path, `${dir}/value.json`, '--project', PROJECT, '--force']);
}
export const list = (value) => Array.isArray(value) ? value.filter(Boolean) : Object.values(value || {});
