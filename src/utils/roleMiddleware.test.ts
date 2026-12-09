import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeClientTokenClaims, evaluateRouteAccess } from './roleMiddleware';

test('evaluateRouteAccess allows public/guest routes', () => {
  const decision = evaluateRouteAccess(
    { role: 'guest', token: null },
    { allowedRoles: ['guest', 'student'] },
  );
  assert.equal(decision.allowed, true);
  assert.equal(decision.reason, 'ok');
});

test('evaluateRouteAccess blocks guest and wrong roles from Super Admin route', () => {
  const guestDecision = evaluateRouteAccess(
    { role: 'guest', token: null },
    { allowedRoles: ['super_admin'], redirectTo: '/super-admin' },
  );
  assert.equal(guestDecision.allowed, false);
  assert.equal(guestDecision.reason, 'unauthenticated');

  const schoolAdminDecision = evaluateRouteAccess(
    { role: 'school_admin', token: 'tok', schoolId: 'sch-1' },
    { allowedRoles: ['super_admin'], redirectTo: '/' },
  );
  assert.equal(schoolAdminDecision.allowed, false);
  assert.equal(schoolAdminDecision.reason, 'forbidden_role');
});

test('evaluateRouteAccess enforces school_id tenant matching for school_admin', () => {
  const sameTenant = evaluateRouteAccess(
    { role: 'school_admin', token: 'tok', schoolId: 'sch-alpha' },
    { allowedRoles: ['school_admin'], requireTenantMatch: true, targetSchoolId: 'sch-alpha' },
  );
  assert.equal(sameTenant.allowed, true);

  const crossTenant = evaluateRouteAccess(
    { role: 'school_admin', token: 'tok', schoolId: 'sch-alpha' },
    { allowedRoles: ['school_admin'], requireTenantMatch: true, targetSchoolId: 'sch-beta' },
  );
  assert.equal(crossTenant.allowed, false);
  assert.equal(crossTenant.reason, 'tenant_mismatch');
});

test('decodeClientTokenClaims parses both 2-part HMAC tokens and 3-part JWT custom claims', () => {
  const futureExp = Date.now() + 60_000;
  const hmacPayload = Buffer.from(
    JSON.stringify({ role: 'school_admin', schoolId: 'sch-sman1', exp: futureExp }),
  ).toString('base64url');
  const decodedHmac = decodeClientTokenClaims(`${hmacPayload}.signature`);
  assert.equal(decodedHmac.role, 'school_admin');
  assert.equal(decodedHmac.schoolId, 'sch-sman1');
  assert.equal(decodedHmac.isExpired, false);

  const jwtPayload = Buffer.from(
    JSON.stringify({ role: 'school_admin', school_id: 'sch-jwt-01', exp: Math.floor(futureExp / 1000) }),
  ).toString('base64url');
  const decodedJwt = decodeClientTokenClaims(`eyJhbGciOiJSUzI1NiJ9.${jwtPayload}.sig`);
  assert.equal(decodedJwt.role, 'school_admin');
  assert.equal(decodedJwt.schoolId, 'sch-jwt-01');
  assert.equal(decodedJwt.isExpired, false);
});
