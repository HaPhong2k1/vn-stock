import test from 'node:test';
import assert from 'node:assert/strict';
import { Auth, readCookie } from '../src/auth.js';

const mem = () => {
  const users = new Map(), sess = new Map();
  return { usersLoad: async () => [...users.values()], userSave: async (u) => users.set(u.username, u), userDelete: async (n) => users.delete(n),
    sessionsLoad: async () => [...sess.values()], sessionSave: async (s) => sess.set(s.id, s), sessionDelete: async (id) => sess.delete(id),
    sessionsDeleteUser: async (n) => { for (const [k, s] of sess) if (s.username === n) sess.delete(k); }, users, sess };
};

test('đăng nhập, phiên, khoá tài khoản, chống dò mật khẩu', async () => {
  delete process.env.ADMIN_PASSWORD;
  const st = mem(), a = new Auth(st, { info() {}, warn() {} });
  await a.init();
  assert.equal(a.needsSetup, true);
  await a.createUser({ username: 'Admin', password: 'secret1', role: 'admin' });
  assert.equal(a.needsSetup, false);
  assert.ok(!JSON.stringify([...st.users.values()]).includes('secret1'), 'không lưu mật khẩu gốc');
  await assert.rejects(a.login('admin', 'sai', { ip: '1' }), /Sai tên đăng nhập/);
  const { token } = await a.login('admin', 'secret1', { ip: '1' });
  assert.equal(a.resolve(token).user.username, 'admin');
  assert.ok(!st.sess.has(token), 'DB chỉ lưu hash của token');
  await a.createUser({ username: 'an.nguyen', password: 'abcdef', active: false });
  await assert.rejects(a.login('an.nguyen', 'abcdef', { ip: '2' }), /chờ duyệt/);
  await a.updateUser('an.nguyen', { active: true });
  const t2 = (await a.login('an.nguyen', 'abcdef', { ip: '2' })).token;
  await a.updateUser('an.nguyen', { active: false });
  assert.equal(a.resolve(t2), null, 'bị khoá => mất phiên');
  await assert.rejects(a.updateUser('admin', { role: 'user' }), /ít nhất 1 quản trị viên/);
  for (let i = 0; i < 8; i++) await a.login('admin', 'x', { ip: '9' }).catch(() => {});
  await assert.rejects(a.login('admin', 'secret1', { ip: '9' }), /thử lại sau/);
  assert.equal(readCookie('a=1; vs_sid=abc%3D; b=2', 'vs_sid'), 'abc=');
});
