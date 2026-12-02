# envcheck

> 零依赖 `.env` 校验器。从现有配置推断 schema，CI 里一条命令查漏补缺。

```bash
envcheck infer .env > .env.schema.json     # 从现有 .env 生成 schema
envcheck validate .env .env.schema.json    # 校验
```

## 为什么用它

| | envcheck | fastify/env-schema | zod + dotenv |
|---|---|---|---|
| 依赖数 | **0** | 2 (Ajv + dotenv) | 2+ |
| 需要写代码 | ❌ **零代码** | ✅ 要写 schema | ✅ 要写 schema |
| 能从现有 .env 推断 | ✅ **`infer`** | ❌ | ❌ |
| 适合 CI | ✅ 单命令 | 需集成进框架 | 需写脚本 |
| 安装体积 | 0 KB | 数 MB | 数 MB |

**核心差异：`infer` 命令。** 你不需要手写 schema——用你已经在跑的 `.env` 生成一份，以后改坏了就知道。


## 零安装使用（CDN）

不需要 npm，不需要 clone。任何有 Node 的地方都能跑：

```bash
# 直接跑（推荐）
npx --yes https://cdn.jsdelivr.net/gh/loveyueyaya/envcheck@v1.0.0/bin/envcheck infer .env

# 或者下载后本地运行
curl -o envcheck.js https://cdn.jsdelivr.net/gh/loveyueyaya/envcheck@v1.0.0/src/envcheck.js
node -e "const {parseEnv,validate}=require('./envcheck.js'); console.log(Object.keys(parseEnv(require('fs').readFileSync('.env','utf8'))))"
```

**压缩版**（浏览器/边缘环境）：
```
https://cdn.jsdelivr.net/gh/loveyueyaya/envcheck@v1.0.0/src/envcheck.min.js
```

**GitHub Actions 里直接用**：
```yaml
- name: Check .env
  run: |
    npx --yes https://cdn.jsdelivr.net/gh/loveyueyaya/envcheck@v1.0.0/bin/envcheck \
      validate .env .env.schema.json
```

## 安装

```bash
# 直接用（无需安装）
node bin/envcheck --help

# 或全局
npm link
envcheck --help
```

## 用法

### 1. 从现有 .env 生成 schema

```bash
envcheck infer .env > .env.schema.json
```

生成：
```json
{
  "version": 1,
  "source": ".env",
  "vars": {
    "DATABASE_URL": { "type": "url", "required": true, "secret": false },
    "API_KEY":      { "type": "string", "required": true, "secret": true, "minLength": 1 },
    "PORT":         { "type": "number", "required": true, "secret": false },
    "DEBUG":        { "type": "boolean", "required": true, "secret": false }
  }
}
```

**自动识别**：`number` / `boolean` / `url` / `email` / `uuid` / `json` / `hex` / `base64` / `string`
**自动标记 secret**：键名含 `SECRET|PASSWORD|TOKEN|KEY|CREDENTIAL|PRIVATE` 的

### 2. 校验

```bash
envcheck validate .env .env.schema.json
```

失败示例：
```
✗ 2 error(s):
  EMPTY_VAR: EMPTY_VAR is required but empty
  SECRET_PASSWORD: SECRET_PASSWORD still has a placeholder value

✗ FAILED
```

成功：
```
✓ 11 vars OK (11 checked)
```

### 3. CI 集成

```yaml
# .github/workflows/ci.yml
- name: Check env completeness
  run: |
    envcheck validate .env.example .env.schema.json --json > result.json
    if [ $? -ne 0 ]; then
      cat result.json
      exit 1
    fi
```

### 4. 只解析（当 dotenv 的零依赖替代）

```bash
envcheck load .env            # 列出所有 key
envcheck load .env --json     # 输出 JSON
```

## 校验能力

| 规则 | 说明 |
|---|---|
| `required` | 缺失或空字符串都报错 |
| `type` | number / boolean / url / email / uuid / json |
| `minLength` / `maxLength` | 长度范围 |
| `enum` | 必须是列表中的值 |
| `pattern` | 正则匹配 |
| `secret` | 检查占位符（`changeme`/`your_key`/`xxx`/`todo`/`<...>`）+ 长度警告 |
| `--strict` | 多余变量也报警 |

## .env 解析能力

正确处理（均有测试覆盖）：

- ✅ 注释（整行 `#` 和行尾 ` # comment`）
- ✅ `export KEY=value` 前缀
- ✅ 双引号 / 单引号
- ✅ 双引号内转义 `\n` `\t` `\"` `\\`
- ✅ 多行值（`A="line1⏎line2"`）
- ✅ 空值（`A=`）
- ✅ UTF-8 BOM
- ✅ CRLF / LF

## 退出码

| 码 | 含义 |
|---|---|
| 0 | 校验通过 |
| 1 | 校验失败 |
| 2 | 用法错误 / 文件读不到 |

## API

```js
const { parseEnv, inferSchema, validate, mask } = require('envcheck')

const env = parseEnv(fs.readFileSync('.env', 'utf8'))
const schema = { vars: { PORT: { type: 'number', required: true } } }
const result = validate(env, schema)
// { ok: false, errors: [{ key, code, message }], warnings: [...] }
```

## 测试

```bash
npm test
# ℹ tests 28
# ℹ pass 28
# ℹ fail 0
```

覆盖：解析（11 项）、类型推断（2 项）、校验规则（9 项）、CLI 端到端（4 项）。

## 已知限制

- 不支持 `.env.vault` / 加密 env
- 不支持变量插值（`$OTHER_VAR`）
- 不校验跨变量约束（如 `MIN <= MAX`）

这三项是刻意的：保持零依赖、单文件、可读。

## License

MIT
