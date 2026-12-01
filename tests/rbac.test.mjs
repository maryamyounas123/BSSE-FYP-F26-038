import assert from 'node:assert/strict'
import test from 'node:test'
import { canAccessPage, canDecidePortfolioRequest } from '../src/lib/role-access.ts'

test('administrator can access all pages and make final request decisions', () => {
  assert.equal(canAccessPage('Admin', '/users'), true)
  assert.equal(canAccessPage('Admin', '/projects'), true)
  assert.equal(canDecidePortfolioRequest('Admin'), true)
})

test('manager roles share workspace pages but not administrator account pages', () => {
  for (const role of ['Portfolio Manager', 'Project Manager']) {
    assert.equal(canAccessPage(role, '/projects'), true)
    assert.equal(canAccessPage(role, '/capacity/alerts'), true)
    assert.equal(canAccessPage(role, '/users'), false)
  }
  assert.equal(canDecidePortfolioRequest('Portfolio Manager'), true)
  assert.equal(canDecidePortfolioRequest('Project Manager'), false)
})

test('team members can access only their self-service pages', () => {
  for (const path of ['/dashboard', '/people', '/people/42', '/leave', '/requests', '/requests/new', '/time-entries']) {
    assert.equal(canAccessPage('Team Member', path), true, path)
  }
  for (const path of ['/users', '/projects', '/planner', '/reports', '/capacity/alerts', '/scenarios', '/team-recommendation']) {
    assert.equal(canAccessPage('Team Member', path), false, path)
  }
})

test('page matching handles a trailing slash and final request decision roles', () => {
  assert.equal(canAccessPage('Team Member', '/leave/'), true)
  assert.equal(canDecidePortfolioRequest('Project Manager'), false)
  assert.equal(canDecidePortfolioRequest('Portfolio Manager'), true)
})
