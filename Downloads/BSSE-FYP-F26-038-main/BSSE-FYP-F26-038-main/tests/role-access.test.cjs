const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const sourcePath = path.join(__dirname, '..', 'src', 'lib', 'role-access.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
})
const moduleObject = { exports: {} }

// Resolve TypeScript path aliases (@/lib/...) to the real file paths so the
// CJS vm runner can require them without a bundler/tsconfig path mapping.
const srcRoot = path.join(__dirname, '..', 'src')
function patchedRequire(id) {
  if (id.startsWith('@/')) {
    const resolved = path.join(srcRoot, id.slice(2))
    // Try the TypeScript source file first, then fall back to plain require.
    const tsSrc = resolved + '.ts'
    if (fs.existsSync(tsSrc)) {
      const depSource = fs.readFileSync(tsSrc, 'utf8')
      const depCompiled = ts.transpileModule(depSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      })
      const depModule = { exports: {} }
      vm.runInNewContext(depCompiled.outputText, { exports: depModule.exports, module: depModule, require: patchedRequire, __dirname: path.dirname(tsSrc) })
      return depModule.exports
    }
  }
  return require(id)
}

vm.runInNewContext(compiled.outputText, {
  exports: moduleObject.exports,
  module: moduleObject,
  require: patchedRequire,
  __dirname: path.dirname(sourcePath),
})
const access = moduleObject.exports

const roles = ['Admin', 'Portfolio Manager', 'Project Manager', 'Team Member']

test('Admin can access all application pages', () => {
  for (const path of ['/dashboard', '/users', '/audit', '/workspace', '/reports', '/projects/42']) {
    assert.equal(access.canAccessPage('Admin', path), true, path)
  }
})

test('Portfolio Manager can access portfolio work but not admin-only areas', () => {
  for (const path of ['/dashboard', '/projects', '/planner', '/people', '/reports', '/projects/cost']) {
    assert.equal(access.canAccessPage('Portfolio Manager', path), true, path)
  }
  for (const path of ['/users', '/users/12', '/audit', '/workspace']) {
    assert.equal(access.canAccessPage('Portfolio Manager', path), false, path)
  }
})

test('Project Manager can access project work but not tenant administration', () => {
  for (const path of ['/dashboard', '/projects/42', '/planner', '/people', '/reports', '/scenarios']) {
    assert.equal(access.canAccessPage('Project Manager', path), true, path)
  }
  for (const path of ['/users', '/audit', '/workspace']) {
    assert.equal(access.canAccessPage('Project Manager', path), false, path)
  }
})

test('Team Member is limited to personal work, hours and leave', () => {
  for (const path of ['/dashboard', '/time-entries', '/time-entries/12', '/leave']) {
    assert.equal(access.canAccessPage('Team Member', path), true, path)
  }
  for (const path of ['/people', '/projects', '/planner', '/requests', '/reports', '/users', '/audit', '/workspace', '/availability']) {
    assert.equal(access.canAccessPage('Team Member', path), false, path)
  }
})

test('Nested admin-only routes remain blocked and query strings do not change access', () => {
  assert.equal(access.canAccessPage('Project Manager', '/workspace/settings?tab=company'), false)
  assert.equal(access.canAccessPage('Team Member', '/projects/42?tab=team'), false)
  for (const role of roles) assert.equal(access.canAccessPage(role, '/403'), true)
})

test('Only Admin and Portfolio Manager can decide portfolio requests', () => {
  assert.equal(access.canDecidePortfolioRequest('Admin'), true)
  assert.equal(access.canDecidePortfolioRequest('Portfolio Manager'), true)
  assert.equal(access.canDecidePortfolioRequest('Project Manager'), false)
  assert.equal(access.canDecidePortfolioRequest('Team Member'), false)
})
