'use strict';

const COLORS = {
  info: '\x1b[36m',
  ok: '\x1b[32m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
  dim: '\x1b[90m',
  reset: '\x1b[0m'
};

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

function stamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function write(level, tag, args) {
  const color = useColor ? COLORS[level] || '' : '';
  const reset = useColor ? COLORS.reset : '';
  const dim = useColor ? COLORS.dim : '';
  const stream = level === 'error' ? process.stderr : process.stdout;
  stream.write(`${dim}${stamp()}${reset} ${color}${tag}${reset} ${args.join(' ')}\n`);
}

module.exports = {
  info: (...a) => write('info', '·', a),
  ok: (...a) => write('ok', '✓', a),
  warn: (...a) => write('warn', '!', a),
  error: (...a) => write('error', '✗', a),
  plain: (...a) => process.stdout.write(a.join(' ') + '\n')
};
