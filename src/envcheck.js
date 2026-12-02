'use strict'

/**
 * envcheck — 零依赖 .env 校验器
 *
 * 导出：
 *   parseEnv(text)            -> { KEY: value }
 *   inferSchema(env)          -> 从现有 .env 推断类型
 *   loadSchema(file)          -> 读 schema.json
 *   validate(env, schema)     -> { ok, errors[], warnings[] }
 *   mask(value)               -> 打码敏感值
 */

const TYPE_PATTERNS = {
  number: /^-?\d+(\.\d+)?$/,
  boolean: /^(true|false|1|0|yes|no|on|off)$/i,
  url: /^https?:\/\/[^\s]+$/,
  email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  json: /^[\[{]/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  port: /^\d{1,5}$/,
  base64: /^[A-Za-z0-9+/]{20,}={0,2}$/,
  hex: /^[0-9a-f]{16,}$/i,
}

/** 解析 .env 文本，支持引号、注释、多行、export 前缀 */
function parseEnv(text) {
  const out = {}
  if (typeof text !== 'string') return out
  // 去 BOM
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('export ')) line = line.slice(7).trim()

    const eq = line.indexOf('=')
    if (eq <= 0) continue

    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()

    // 带引号的值
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      const q = val[0]
      val = val.slice(1, -1)
      if (q === '"') {
        // 双引号内处理转义
        val = val.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      }
    } else {
      // 无引号：去掉行尾注释（但要小心值里本来就有 #）
      const hashIdx = val.indexOf(' #')
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim()
    }

    // 多行值（以引号开始但不在同一行结束）
    if (val.startsWith('"') && !val.endsWith('"')) {
      let acc = val.slice(1)
      while (i + 1 < lines.length) {
        i++
        const next = lines[i]
        if (next.endsWith('"')) {
          acc += '\n' + next.slice(0, -1)
          break
        }
        acc += '\n' + next
      }
      val = acc
    }

    out[key] = val
  }
  return out
}

/** 从一组值推断类型 */
function inferType(value) {
  if (value === '' ) return 'string'
  if (TYPE_PATTERNS.number.test(value)) return 'number'
  if (TYPE_PATTERNS.boolean.test(value)) return 'boolean'
  if (TYPE_PATTERNS.url.test(value)) return 'url'
  if (TYPE_PATTERNS.email.test(value)) return 'email'
  if (TYPE_PATTERNS.uuid.test(value)) return 'uuid'
  if (TYPE_PATTERNS.json.test(value)) return 'json'
  if (TYPE_PATTERNS.hex.test(value)) return 'hex'
  if (TYPE_PATTERNS.base64.test(value)) return 'base64'
  return 'string'
}

/** 从 .env 推断 schema */
function inferSchema(env, sampleName) {
  const schema = { version: 1, source: sampleName || 'inferred', vars: {} }
  for (const [key, value] of Object.entries(env)) {
    const type = inferType(value)
    const looksSecret = /SECRET|PASSWORD|TOKEN|KEY|CREDENTIAL|PRIVATE/i.test(key)
    schema.vars[key] = {
      type,
      required: true,
      secret: looksSecret,
      ...(type === 'string' && value.length > 0 ? { minLength: 1 } : {}),
    }
  }
  return schema
}

/** 读 schema 文件 */
function loadSchema(file) {
  const raw = require('node:fs').readFileSync(file, 'utf8')
  const j = JSON.parse(raw)
  if (!j.vars || typeof j.vars !== 'object') throw new Error('schema 缺少 vars 字段')
  return j
}

/** 校验 */
function validate(env, schema, opts = {}) {
  const errors = []
  const warnings = []
  const vars = schema.vars || {}
  const allowExtra = opts.allowExtra !== false

  for (const [key, spec] of Object.entries(vars)) {
    const present = Object.prototype.hasOwnProperty.call(env, key)
    const value = present ? env[key] : undefined

    // required
    if (spec.required && (!present || value === '')) {
      errors.push({ key, code: 'MISSING', message: `${key} is required but ${present ? 'empty' : 'missing'}` })
      continue
    }
    if (!present) continue

    // type
    if (spec.type && spec.type !== 'string') {
      const pat = TYPE_PATTERNS[spec.type]
      if (pat && !pat.test(value)) {
        errors.push({ key, code: 'TYPE', message: `${key} should be ${spec.type}, got ${mask(value)}` })
      }
    }

    // minLength / maxLength
    if (typeof spec.minLength === 'number' && value.length < spec.minLength) {
      errors.push({ key, code: 'TOO_SHORT', message: `${key} is shorter than ${spec.minLength}` })
    }
    if (typeof spec.maxLength === 'number' && value.length > spec.maxLength) {
      errors.push({ key, code: 'TOO_LONG', message: `${key} is longer than ${spec.maxLength}` })
    }

    // enum
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
      errors.push({ key, code: 'NOT_IN_ENUM', message: `${key} must be one of ${spec.enum.join(', ')}` })
    }

    // pattern
    if (typeof spec.pattern === 'string') {
      try {
        if (!new RegExp(spec.pattern).test(value)) {
          errors.push({ key, code: 'PATTERN', message: `${key} does not match /${spec.pattern}/ ` })
        }
      } catch {
        warnings.push({ key, code: 'BAD_PATTERN', message: `${key} has invalid regex in schema` })
      }
    }

    // secret 值不能是常见占位符
    if (spec.secret) {
      if (/^(changeme|your[_-]?key|xxx+|todo|placeholder|<.*>)$/i.test(value)) {
        errors.push({ key, code: 'PLACEHOLDER', message: `${key} still has a placeholder value` })
      }
      if (value.length < 8) {
        warnings.push({ key, code: 'SHORT_SECRET', message: `${key} is only ${value.length} chars, likely too weak` })
      }
    }
  }

  // 多余变量
  if (!allowExtra) {
    for (const key of Object.keys(env)) {
      if (!Object.prototype.hasOwnProperty.call(vars, key)) {
        warnings.push({ key, code: 'EXTRA', message: `${key} is not in schema` })
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings }
}

/** 打码 */
function mask(value) {
  if (typeof value !== 'string') return String(value)
  if (value.length <= 8) return '***'
  return value.slice(0, 3) + '***' + value.slice(-2)
}

module.exports = { parseEnv, inferSchema, inferType, loadSchema, validate, mask, TYPE_PATTERNS }
