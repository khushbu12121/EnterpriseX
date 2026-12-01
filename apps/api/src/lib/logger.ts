// Minimal structured JSON logger (no secrets are ever passed in).
type Level = 'debug' | 'info' | 'warn' | 'error';
const isSilent = () => process.env.LOG_SILENT === 'true' || (process.env.NODE_ENV === 'test' && !process.env.LOG_IN_TESTS);
function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  if (isSilent()) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, service: 'enterprisex-api', ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}
export const logger = {
  debug: (m: string, f?: Record<string, unknown>) => log('debug', m, f),
  info: (m: string, f?: Record<string, unknown>) => log('info', m, f),
  warn: (m: string, f?: Record<string, unknown>) => log('warn', m, f),
  error: (m: string, f?: Record<string, unknown>) => log('error', m, f),
};
