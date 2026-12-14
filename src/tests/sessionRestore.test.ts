import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySessionResponse } from '../utils/sessionRestore';

test('only a confirmed 401 signs the customer out; network/5xx offer retry; success keeps the session', () => {
  assert.equal(classifySessionResponse({ success: true, data: { id: 'u' } }), 'signed_in');
  assert.equal(classifySessionResponse({ success: false, error: { status: 401, code: 'HTTP_401' } }), 'signed_out');
  for (const err of [{ status: 500 }, { status: 503 }, { code: 'NETWORK_ERROR' }, 'offline', undefined]) {
    assert.equal(classifySessionResponse({ success: false, error: err }), 'retry', JSON.stringify(err));
  }
  assert.equal(classifySessionResponse({ success: true, data: undefined }), 'retry');
  assert.equal(classifySessionResponse(null), 'retry');
});
