import test from 'node:test';
import assert from 'node:assert/strict';
import { generate } from 'otplib';

const BASE = process.env.TEST_API_URL || 'http://localhost:5000/api';

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    }
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  return { status: res.status, data };
}

test('CloudResolve 25-Case Comprehensive Test Suite', async (t) => {
  const suffix = Date.now();
  const emp1Email = `emp1_${suffix}@test.local`;
  const emp2Email = `emp2_${suffix}@test.local`;
  let adminToken = '';
  let emp1Token = '';
  let emp2Token = '';
  let emp2Id = '';
  let inc1Id = '';
  let inc2Id = '';
  let inc3Id = '';
  let uploadedFilename = '';

  await t.test('TC-01: Health & storage metadata endpoint', async () => {
    const r = await req('/health');
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.storage?.database, 'MongoDB');
    assert.ok(r.data.storage?.uploads?.includes('local-disk'));
  });

  await t.test('TC-02: Request without token returns 401', async () => {
    const r = await req('/incidents');
    assert.equal(r.status, 401);
  });

  await t.test('TC-03: Request with invalid JWT returns 401', async () => {
    const r = await req('/incidents', {
      headers: { Authorization: 'Bearer invalid.jwt.token' }
    });
    assert.equal(r.status, 401);
  });

  await t.test('TC-04: Register employee ignores admin role injection', async () => {
    const r = await req('/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Employee One',
        email: emp1Email,
        password: 'Password123!',
        role: 'admin'
      })
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.role, 'employee');
    assert.ok(r.data.token);
    emp1Token = r.data.token;
  });

  await t.test('TC-05: Registration rejects invalid email or short password', async () => {
    const r = await req('/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bad', email: 'not-an-email', password: '123' })
    });
    assert.equal(r.status, 400);
  });

  await t.test('TC-06: Duplicate email registration returns 409', async () => {
    const r = await req('/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Employee One Dup',
        email: emp1Email,
        password: 'Password123!'
      })
    });
    assert.equal(r.status, 409);
  });

  await t.test('TC-07: Login with wrong password returns 401', async () => {
    const r = await req('/login', {
      method: 'POST',
      body: JSON.stringify({ email: emp1Email, password: 'WrongPassword!' })
    });
    assert.equal(r.status, 401);
  });

  await t.test('TC-08: Admin login succeeds with admin role', async () => {
    const r = await req('/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.ADMIN_EMAIL || 'admin@example.com',
        password: process.env.ADMIN_PASSWORD || 'AdminPassword123!'
      })
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.role, 'admin');
    adminToken = r.data.token;
  });

  await t.test('TC-09: Change password rejects wrong current password and updates valid one', async () => {
    const bad = await req('/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({ currentPassword: 'WrongPassword!', newPassword: 'ChangedPass123!' })
    });
    assert.equal(bad.status, 401);

    const good = await req('/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({ currentPassword: 'Password123!', newPassword: 'ChangedPass123!' })
    });
    assert.equal(good.status, 200);
    assert.equal(good.data.ok, true);
  });

  await t.test('TC-10: Forgot password & reset password flow works', async () => {
    const forgot = await req('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: emp1Email })
    });
    assert.equal(forgot.status, 200);
    assert.ok(forgot.data.devResetToken);

    const reset = await req('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: emp1Email,
        token: forgot.data.devResetToken,
        newPassword: 'ResetPass123!'
      })
    });
    assert.equal(reset.status, 200);

    const login = await req('/login', {
      method: 'POST',
      body: JSON.stringify({ email: emp1Email, password: 'ResetPass123!' })
    });
    assert.equal(login.status, 200);
    emp1Token = login.data.token;
  });

  await t.test('TC-11: 2FA TOTP setup, verification, login challenge, and disable', async () => {
    const setup = await req('/auth/2fa/setup', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(setup.status, 200);
    assert.ok(setup.data.secret);
    assert.ok(setup.data.qrDataUrl.startsWith('data:image/png'));

    const code1 = await generate({ secret: setup.data.secret });
    const verify = await req('/auth/2fa/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({ code: code1 })
    });
    assert.equal(verify.status, 200);
    assert.equal(verify.data.twoFactorEnabled, true);

    const challenge = await req('/login', {
      method: 'POST',
      body: JSON.stringify({ email: emp1Email, password: 'ResetPass123!' })
    });
    assert.equal(challenge.status, 200);
    assert.equal(challenge.data.requires2FA, true);

    const code2 = await generate({ secret: setup.data.secret });
    const fullLogin = await req('/login', {
      method: 'POST',
      body: JSON.stringify({ email: emp1Email, password: 'ResetPass123!', totpCode: code2 })
    });
    assert.equal(fullLogin.status, 200);
    assert.ok(fullLogin.data.token);

    const disableFail = await req('/auth/2fa/disable', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fullLogin.data.token}` }
    });
    assert.equal(disableFail.status, 401);

    const disable = await req('/auth/2fa/disable', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fullLogin.data.token}` },
      body: JSON.stringify({ password: 'ResetPass123!' })
    });
    assert.equal(disable.status, 200);
    assert.equal(disable.data.twoFactorEnabled, false);
  });

  await t.test('TC-12: Create Critical incident sets 4-hour SLA dueAt & rejects invalid priority', async () => {
    const bad = await req('/incidents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({
        title: 'Invalid Priority Test',
        description: 'Should fail',
        priority: 'Urgent',
        category: 'Server'
      })
    });
    assert.equal(bad.status, 400);
    const r = await req('/incidents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({
        title: `Critical API Outage ${suffix}`,
        description: 'Gateway returning 502',
        priority: 'Critical',
        category: 'Server'
      })
    });
    assert.equal(r.status, 201);
    inc1Id = r.data._id;
    const hours = (new Date(r.data.dueAt) - new Date(r.data.createdAt)) / 3600000;
    assert.ok(hours > 3.9 && hours < 4.1);
  });

  await t.test('TC-13: Multipart attachment upload & authenticated download', async () => {
    const fd = new FormData();
    fd.append('title', `Log Attachment Incident ${suffix}`);
    fd.append('description', 'Attached server log');
    fd.append('priority', 'Medium');
    fd.append('category', 'Application');
    fd.append('attachments', new Blob(['ERROR: connection timeout'], { type: 'text/plain' }), 'app.log');

    const created = await req('/incidents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: fd
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.attachments.length, 1);
    inc2Id = created.data._id;
    uploadedFilename = created.data.attachments[0].filename;

    const noAuth = await req(`/uploads/${uploadedFilename}`);
    assert.equal(noAuth.status, 401);

    const queryAuth = await req(`/uploads/${uploadedFilename}?token=${encodeURIComponent(emp1Token)}`);
    assert.equal(queryAuth.status, 401);

    const withAuth = await req(`/uploads/${uploadedFilename}`, {
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(withAuth.status, 200);
    assert.ok(String(withAuth.data).includes('ERROR: connection timeout'));
  });

  await t.test('TC-14: Unsupported attachment file type (.exe) returns 400', async () => {
    const fd = new FormData();
    fd.append('attachments', new Blob(['MZ'], { type: 'application/octet-stream' }), 'malware.exe');
    const r = await req(`/incidents/${inc1Id}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: fd
    });
    assert.equal(r.status, 400);
  });

  await t.test('TC-15: Other employee cannot view another user incident (404)', async () => {
    const reg2 = await req('/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Engineer Two', email: emp2Email, password: 'Password123!' })
    });
    assert.equal(reg2.status, 200);
    emp2Token = reg2.data.token;
    emp2Id = reg2.data.user.id;

    const r = await req(`/incidents/${inc1Id}`, {
      headers: { Authorization: `Bearer ${emp2Token}` }
    });
    assert.equal(r.status, 404);

    const attForbidden = await req(`/uploads/${uploadedFilename}`, {
      headers: { Authorization: `Bearer ${emp2Token}` }
    });
    assert.equal(attForbidden.status, 403);
  });

  await t.test('TC-16: Employee cannot delete incident (403)', async () => {
    const r = await req(`/incidents/${inc1Id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(r.status, 403);
  });

  await t.test('TC-17: Non-admin cannot access /api/users or /api/settings (403)', async () => {
    const u = await req('/users', { headers: { Authorization: `Bearer ${emp1Token}` } });
    const s = await req('/settings', { headers: { Authorization: `Bearer ${emp1Token}` } });
    assert.equal(u.status, 403);
    assert.equal(s.status, 403);
  });

  await t.test('TC-18: Admin promotes employee to engineer and rejects invalid role', async () => {
    const bad = await req(`/users/${emp2Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'superadmin' })
    });
    assert.equal(bad.status, 400);

    const good = await req(`/users/${emp2Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'engineer' })
    });
    assert.equal(good.status, 200);
    assert.equal(good.data.role, 'engineer');
  });

  await t.test('TC-19: Admin assigns incident and creates notification for engineer', async () => {
    const assign = await req(`/incidents/${inc1Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ assignee: emp2Id })
    });
    assert.equal(assign.status, 200);
    assert.equal(assign.data.assignee._id, emp2Id);

    const notifs = await req('/notifications', {
      headers: { Authorization: `Bearer ${emp2Token}` }
    });
    assert.equal(notifs.status, 200);
    assert.ok(notifs.data.unreadCount >= 1);
  });

  await t.test('TC-20: Mark notifications as read resets unreadCount to 0', async () => {
    const mark = await req('/notifications/read', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${emp2Token}` },
      body: JSON.stringify({})
    });
    assert.equal(mark.status, 200);

    const notifs = await req('/notifications', {
      headers: { Authorization: `Bearer ${emp2Token}` }
    });
    assert.equal(notifs.data.unreadCount, 0);
  });

  await t.test('TC-21: Resolution notes required when resolving; field-level diff recorded', async () => {
    const bad = await req(`/incidents/${inc1Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${emp2Token}` },
      body: JSON.stringify({ status: 'Resolved' })
    });
    assert.equal(bad.status, 400);

    const good = await req(`/incidents/${inc1Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${emp2Token}` },
      body: JSON.stringify({
        status: 'Resolved',
        resolutionNotes: 'Restarted gateway pods and verified 200 OK.'
      })
    });
    assert.equal(good.status, 200);
    assert.equal(good.data.status, 'Resolved');
    assert.ok(good.data.resolvedAt);
    assert.ok(good.data.history.some((h) => h.action === 'Status changed from Open to Resolved'));
  });

  await t.test('TC-22: Add comment validates empty input and appends comment + history', async () => {
    const bad = await req(`/incidents/${inc1Id}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({ text: '   ' })
    });
    assert.equal(bad.status, 400);

    const good = await req(`/incidents/${inc1Id}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({ text: 'Confirmed resolved from client side.' })
    });
    assert.equal(good.status, 200);
    assert.equal(good.data.comments.length, 1);
    assert.ok(good.data.history.some((h) => h.action === 'Comment added'));
  });

  await t.test('TC-23: Server-side search, assignedToMe filter, MTTR & SLA trend stats', async () => {
    const r = await req(`/incidents?q=${suffix}&assignedToMe=true&page=1&limit=5&sort=priority`, {
      headers: { Authorization: `Bearer ${emp2Token}` }
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.total, 1);
    assert.equal(r.data.items[0]._id, inc1Id);
    assert.ok(typeof r.data.stats.mttrHours === 'number');
    assert.ok(typeof r.data.stats.slaCompliancePct === 'number');
    assert.equal(r.data.stats.trend.length, 7);
  });

  await t.test('TC-24: Category auto-assignment rule assigns new Database incident', async () => {
    const saveRule = await req('/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        autoAssignMap: { Database: emp2Id },
        autoEscalate: false,
        webhookUrl: '',
        alertEmail: ''
      })
    });
    assert.equal(saveRule.status, 200);

    const created = await req('/incidents', {
      method: 'POST',
      headers: { Authorization: `Bearer ${emp1Token}` },
      body: JSON.stringify({
        title: `Auto-Assigned DB Issue ${suffix}`,
        description: 'Connection pool exhausted',
        priority: 'High',
        category: 'Database'
      })
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.assignee, emp2Id);
    assert.ok(created.data.history.some((h) => h.action.includes('Auto-assigned')));
    inc3Id = created.data._id;

    // Reset auto-assign rule
    await req('/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ autoAssignMap: {}, autoEscalate: false, webhookUrl: '', alertEmail: '' })
    });
  });

  await t.test('TC-25: Admin bulk status update (requires notes) and bulk delete clean up test incidents', async () => {
    const bulkNoNotes = await req('/incidents/bulk', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ids: [inc2Id, inc3Id], action: 'status', value: 'Closed' })
    });
    assert.equal(bulkNoNotes.status, 400);

    const bulkStatus = await req('/incidents/bulk', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        ids: [inc2Id, inc3Id],
        action: 'status',
        value: 'Closed',
        resolutionNotes: 'Closed after automated verification.'
      })
    });
    assert.equal(bulkStatus.status, 200);
    assert.equal(bulkStatus.data.count, 2);

    const bulkDel = await req('/incidents/bulk', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ids: [inc1Id, inc2Id, inc3Id], action: 'delete' })
    });
    assert.equal(bulkDel.status, 200);
    assert.equal(bulkDel.data.count, 3);
  });
});
