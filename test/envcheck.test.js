#!/usr/bin/env node
'use strict';
/** envcheck 测试 — 零依赖，node:test */
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { parseEnv, inferSchema, inferType, validate, mask } = require('../src/envcheck.js');

const CLI = path.join(__dirname, '..', 'bin', 'envcheck');

test('parseEnv: 基础 key=value', () => {
  const r = parseEnv('A=1\nB=2');
  assert.deepStrictEqual(r, { A: '1', B: '2' });
});

test('parseEnv: 忽略注释与空行', () => {
  const r = parseEnv('# comment\n\nA=1\n   \nB=2');
  assert.deepStrictEqual(r, { A: '1', B: '2' });
});

test('parseEnv: export 前缀', () => {
  const r = parseEnv('export A=1');
  assert.deepStrictEqual(r, { A: '1' });
});

test('parseEnv: 双引号去引号', () => {
  const r = parseEnv('A="hello world"');
  assert.strictEqual(r.A, 'hello world');
});

test('parseEnv: 单引号去引号', () => {
  const r = parseEnv("A='hello world'");
  assert.strictEqual(r.A, 'hello world');
});

test('parseEnv: 双引号内转义 n', () => {
  const r = parseEnv('A="line1\\nline2"');
  assert.strictEqual(r.A, 'line1\nline2');
});

test('parseEnv: 行尾注释被去掉', () => {
  const r = parseEnv('A=value # comment');
  assert.strictEqual(r.A, 'value');
});

test('parseEnv: 多行值', () => {
  const r = parseEnv('A="line1\nline2"\nB=2');
  assert.strictEqual(r.A, 'line1\nline2');
  assert.strictEqual(r.B, '2');
});

test('parseEnv: 空值', () => {
  const r = parseEnv('A=');
  assert.strictEqual(r.A, '');
});

test('parseEnv: UTF-8 BOM', () => {
  const r = parseEnv('\uFEFFA=1');
  assert.deepStrictEqual(r, { A: '1' });
});

test('parseEnv: 非字符串输入返回空对象', () => {
  assert.deepStrictEqual(parseEnv(null), {});
  assert.deepStrictEqual(parseEnv(123), {});
});

test('inferType: 各类型识别', () => {
  assert.strictEqual(inferType('123'), 'number');
  assert.strictEqual(inferType('12.5'), 'number');
  assert.strictEqual(inferType('true'), 'boolean');
  assert.strictEqual(inferType('https://x.com'), 'url');
  assert.strictEqual(inferType('a@b.co'), 'email');
  assert.strictEqual(inferType('550e8400-e29b-41d4-a716-446655440000'), 'uuid');
  assert.strictEqual(inferType('{"a":1}'), 'json');
  assert.strictEqual(inferType('hello'), 'string');
});

test('inferSchema: secret 检测', () => {
  const s = inferSchema({ API_KEY: 'x', DB_PASSWORD: 'y', NAME: 'z' });
  assert.strictEqual(s.vars.API_KEY.secret, true);
  assert.strictEqual(s.vars.DB_PASSWORD.secret, true);
  assert.strictEqual(s.vars.NAME.secret, false);
});

test('validate: 缺失必填项', () => {
  const schema = { vars: { A: { type: 'string', required: true } } };
  const r = validate({}, schema);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors[0].code, 'MISSING');
});

test('validate: 空字符串视为缺失', () => {
  const schema = { vars: { A: { type: 'string', required: true } } };
  const r = validate({ A: '' }, schema);
  assert.strictEqual(r.ok, false);
});

test('validate: 类型错误', () => {
  const schema = { vars: { PORT: { type: 'number', required: true } } };
  const r = validate({ PORT: 'abc' }, schema);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors[0].code, 'TYPE');
});

test('validate: 类型正确', () => {
  const schema = { vars: { PORT: { type: 'number', required: true } } };
  const r = validate({ PORT: '8080' }, schema);
  assert.strictEqual(r.ok, true);
});

test('validate: enum 校验', () => {
  const schema = { vars: { ENV: { type: 'string', required: true, enum: ['dev', 'prod'] } } };
  assert.strictEqual(validate({ ENV: 'dev' }, schema).ok, true);
  assert.strictEqual(validate({ ENV: 'staging' }, schema).ok, false);
});

test('validate: pattern 校验', () => {
  const schema = { vars: { ID: { type: 'string', required: true, pattern: '^[a-z]+$' } } };
  assert.strictEqual(validate({ ID: 'abc' }, schema).ok, true);
  assert.strictEqual(validate({ ID: 'ABC' }, schema).ok, false);
});

test('validate: minLength', () => {
  const schema = { vars: { K: { type: 'string', required: true, minLength: 5 } } };
  assert.strictEqual(validate({ K: 'abc' }, schema).ok, false);
  assert.strictEqual(validate({ K: 'abcde' }, schema).ok, true);
});

test('validate: 占位符检测', () => {
  const schema = { vars: { SECRET: { type: 'string', required: true, secret: true } } };
  for (const bad of ['changeme', 'your_key', 'xxx', 'todo', 'placeholder', '<value>']) {
    const r = validate({ SECRET: bad }, schema);
    assert.strictEqual(r.ok, false, `${bad} 应该被拒绝`);
  }
});

test('validate: 弱 secret 警告', () => {
  const schema = { vars: { KEY: { type: 'string', required: true, secret: true } } };
  const r = validate({ KEY: 'short' }, schema);
  assert.ok(r.warnings.some(w => w.code === 'SHORT_SECRET'));
});

test('validate: --strict 下多余变量报警', () => {
  const schema = { vars: { A: { type: 'string', required: true } } };
  const r = validate({ A: '1', EXTRA: '2' }, schema, { allowExtra: false });
  assert.ok(r.warnings.some(w => w.code === 'EXTRA'));
});

test('mask: 打码', () => {
  assert.strictEqual(mask('short'), '***');
  assert.strictEqual(mask('sk_live_abcdefgh'), 'sk_***gh');
});

test('CLI: infer 输出合法 JSON', () => {
  const tmp = path.join(os.tmpdir(), `env-${Date.now()}.env`);
  fs.writeFileSync(tmp, 'A=1\nB=true\nC=https://x.com\n');
  const out = execFileSync(process.execPath, [CLI, 'infer', tmp], { encoding: 'utf8' });
  const j = JSON.parse(out);
  assert.strictEqual(j.version, 1);
  assert.strictEqual(j.vars.A.type, 'number');
  assert.strictEqual(j.vars.B.type, 'boolean');
  assert.strictEqual(j.vars.C.type, 'url');
  fs.unlinkSync(tmp);
});

test('CLI: validate 退出码 0（通过）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
  const envFile = path.join(dir, '.env');
  const schemaFile = path.join(dir, 's.json');
  fs.writeFileSync(envFile, 'PORT=8080\n');
  fs.writeFileSync(schemaFile, JSON.stringify({ vars: { PORT: { type: 'number', required: true } } }));
  const out = execFileSync(process.execPath, [CLI, 'validate', envFile, schemaFile], { encoding: 'utf8' });
  assert.ok(out.includes('OK'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI: validate 退出码 1（失败）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
  const envFile = path.join(dir, '.env');
  const schemaFile = path.join(dir, 's.json');
  fs.writeFileSync(envFile, 'PORT=abc\n');
  fs.writeFileSync(schemaFile, JSON.stringify({ vars: { PORT: { type: 'number', required: true } } }));
  assert.throws(() => {
    execFileSync(process.execPath, [CLI, 'validate', envFile, schemaFile], { encoding: 'utf8', stdio: 'pipe' });
  }, (e) => e.status === 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI: validate --json 输出可解析', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
  const envFile = path.join(dir, '.env');
  const schemaFile = path.join(dir, 's.json');
  fs.writeFileSync(envFile, 'PORT=abc\n');
  fs.writeFileSync(schemaFile, JSON.stringify({ vars: { PORT: { type: 'number', required: true } } }));
  try {
    execFileSync(process.execPath, [CLI, 'validate', envFile, schemaFile, '--json'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    const j = JSON.parse(e.stdout);
    assert.strictEqual(j.ok, false);
    assert.ok(Array.isArray(j.errors));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
