// Finds every sentence the app can show: the t(), tn() and msg() calls in src/, and the messages the server
// composes (errors, activity lines, report notes). Used by scripts/i18n-checks.mjs and by `node scripts/i18n-extract.mjs`
// to list sentences that still lack a Hindi or Bengali translation.
import { parse } from '@babel/parser';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_FILES = ['access', 'analytics', 'analytics-export', 'api', 'catalog', 'directory', 'domain', 'notifications', 'passkeys', 'push', 'records', 'sweep', 'tracking'];
const SERVER_PROPS = new Set(['message', 'note', 'label', 'calculation', 'window', 'method', 'reason', 'title', 'body', 'preview', 'error', 'rule', 'hint', 'detail', 'summary']);
const LETTERS = /[A-Za-z]{2}/;

function nameOf(node) {
  if (!node) return 'value';
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') return node.computed ? nameOf(node.object) : node.property.name;
  if (node.type === 'CallExpression') return node.callee.type === 'MemberExpression' && ['toLowerCase', 'toUpperCase', 'toFixed', 'slice', 'join', 'trim', 'toString'].includes(node.callee.property.name)
    ? nameOf(node.callee.object) : nameOf(node.callee);
  if (node.type === 'AwaitExpression' || node.type === 'UnaryExpression') return nameOf(node.argument);
  return 'value';
}

// Every sentence a node can produce. Expressions become {placeholders}; a conditional contributes both branches.
export function patterns(node) {
  if (!node) return [null];
  switch (node.type) {
    case 'StringLiteral': return [node.value];
    case 'TemplateLiteral': {
      let results = [node.quasis[0].value.cooked];
      node.expressions.forEach((expression, index) => {
        const options = patterns(expression);
        results = results.flatMap((prefix) => options.map((option) => prefix + (option ?? `{${nameOf(expression)}}`)))
          .map((text) => text);
        results = results.map((text) => text + node.quasis[index + 1].value.cooked);
      });
      return results.slice(0, 16);
    }
    case 'BinaryExpression':
      if (node.operator !== '+') return [null];
      return patterns(node.left).flatMap((left) => patterns(node.right).map((right) => (left ?? `{${nameOf(node.left)}}`) + (right ?? `{${nameOf(node.right)}}`))).slice(0, 16);
    case 'ConditionalExpression': return [...patterns(node.consequent), ...patterns(node.alternate)];
    case 'ParenthesizedExpression': return patterns(node.expression);
    default: return [null];
  }
}

function dedupe(text) {
  const seen = new Map();
  return text.replace(/\{(\w+)\}/g, (_, name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? `{${name}}` : `{${name}${count}}`;
  });
}

function visit(node, callback, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  callback(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'extra') continue;
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => child && typeof child.type === 'string' && visit(child, callback, node));
    else if (value && typeof value.type === 'string') visit(value, callback, node);
  }
}

const parseFile = (file) => parse(readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx'] });
const usable = (text) => typeof text === 'string' && LETTERS.test(text.replace(/\{\w+\}/g, '')) && text.replace(/\{\w+\}/g, '').trim().length > 1;

export function clientSentences() {
  const found = new Map(); // sentence -> files
  const problems = [];
  const dir = join(root, 'src');
  for (const name of readdirSync(dir).filter((file) => /\.(jsx|mjs)$/.test(file) && file !== 'i18n.mjs')) {
    const ast = parseFile(join(dir, name));
    visit(ast, (node) => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier') return;
      const fn = node.callee.name;
      if (!['t', 'tn', 'msg'].includes(fn)) return;
      const positions = fn === 'tn' ? [1, 2] : [0];
      for (const at of positions) {
        const arg = node.arguments[at];
        if (!arg) continue;
        if (arg.type === 'TemplateLiteral' && arg.expressions.length) { problems.push(`${name}:${arg.loc.start.line} template literal passed to ${fn}()`); continue; }
        // t(variable) shows a sentence declared elsewhere with msg(); only literals are listed here.
        for (const text of patterns(arg)) {
          if (text === null || !usable(text)) continue;
          if (!found.has(text)) found.set(text, new Set());
          found.get(text).add(name);
        }
      }
    });
  }
  return { found, problems };
}

// Browser modules whose errors reach the screen through tm(): file reading and the route planner.
const CLIENT_ERROR_FILES = ['importFile', 'dispatch'];
const ERRORS = ['DomainError', 'Error', 'AccessError', 'HttpError'];
// `new tools.DomainError(...)` names the class through an object, so look at the property name too.
const calleeName = (callee) => callee?.type === 'Identifier' ? callee.name : callee?.type === 'MemberExpression' && !callee.computed ? callee.property.name : null;

export function serverSentences() {
  const found = new Map();
  const files = [...SERVER_FILES.map((base) => ['server', base]), ...CLIENT_ERROR_FILES.map((base) => ['src', base])];
  for (const [folder, base] of files) {
    const name = base + '.mjs';
    const ast = parseFile(join(root, folder, name));
    const add = (node) => {
      for (const raw of patterns(node)) {
        if (raw === null) continue;
        const text = dedupe(raw);
        if (!usable(text) || !/[ ]|^[A-Z][a-z]{4,}/.test(text) || /^[a-z-]+$/.test(text)) continue;
        if (!found.has(text)) found.set(text, new Set());
        found.get(text).add(name);
      }
    };
    visit(ast, (node, parent) => {
      if (node.type === 'NewExpression' && ERRORS.includes(calleeName(node.callee))) add(node.arguments[0]);
      // Alerts: add(recipient, category, key, title, body) in notifications.mjs.
      else if (node.type === 'CallExpression' && base === 'notifications' && calleeName(node.callee) === 'add') { add(node.arguments[3]); add(node.arguments[4]); }
      else if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && ['Error', 'fail', 'reject', 'deny'].includes(node.callee.name)) add(node.arguments[0]);
      else if (node.type === 'ObjectProperty' && !node.computed && SERVER_PROPS.has(node.key.name ?? node.key.value) && node.value.type !== 'ObjectExpression') add(node.value);
      else if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier' && ['message', 'note', 'preview', 'verb', 'prep'].includes(node.left.name)) add(node.right);
      else if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && ['message', 'note', 'method'].includes(node.id.name)) add(node.init);
      else if (node.type === 'ArrayExpression' && parent?.type === 'ObjectProperty' && ['notes'].includes(parent.key.name)) {
        // Notes may be spread in conditionally: ...(filters.shelter ? ['…'] : []).
        const each = (element) => {
          if (element?.type === 'SpreadElement') return each(element.argument);
          if (element?.type === 'ConditionalExpression') return [element.consequent, element.alternate].forEach(each);
          if (element?.type === 'ArrayExpression') return element.elements.forEach(each);
          return add(element);
        };
        node.elements.forEach(each);
      }
    });
  }
  return found;
}

const FIXED = [
  // Words that are stored or sent as data but shown to people. They are translated wherever they appear.
  'Blankets', 'Jackets', 'Sweaters', 'Winter kits', 'Urgent', 'High', 'Normal', 'coordinator', 'shelter', 'volunteer', 'demo',
  'Usable', 'Damaged', 'Wrong size', 'Other', 'Latitude', 'Longitude', 'Demo', 'Delhi NCR', 'Kolkata', 'pending', 'accepted', 'cancelled', 'received',
  'Local file', 'Failed to fetch', 'These figures describe sample records, not field impact.', 'Demo or synthetic sample data. These figures describe sample records, not field impact.', 'Recorded drive data.', 'Adult S', 'Adult M', 'Adult L', 'Adult XL', 'Child S', 'Child M', 'Child L',
];
export const fixedSentences = () => FIXED;

export async function enumSentences() {
  const catalog = await import('../server/catalog.mjs');
  const domain = await import('../server/domain.mjs');
  const notifications = await import('../server/notifications.mjs');
  return [...Object.values(notifications.CATEGORIES ?? {}), ...(catalog.ITEMS ?? []), ...(catalog.SIZES ?? []), ...(domain.PRIORITIES ?? []), ...(domain.CONDITIONS ?? [])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { found, problems } = clientSentences();
  const server = serverSentences();
  const { default: hi } = await import('../src/locales/hi.mjs');
  const { default: bn } = await import('../src/locales/bn.mjs');
  const all = new Map([...found, ...server, ...[...fixedSentences(), ...await enumSentences()].map((key) => [key, 'enum'])]);
  const missing = [...all.keys()].filter((key) => !(key in hi) || !(key in bn));
  console.log(`${found.size} interface sentences, ${server.size} server sentences, ${missing.length} without both translations`);
  for (const problem of problems) console.log('PROBLEM', problem);
  if (process.argv.includes('--list')) for (const key of missing) console.log(JSON.stringify(key));
}
