import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const app = createApp();
const LOGIN = '/api/tournaments/K7M2P4QX/session';

function post(path: string, body: string, headers: Record<string, string> = {}) {
  return request(app).post(path).set({ 'Content-Type': 'application/json', ...headers }).send(body);
}

describe('malformed requests', () => {
  it.each([
    ['a path that is not encoded correctly', '/api/tournaments/%ZZ/session', '{}'],
    ['a NUL character in the path', '/api/tournaments/%00/session', '{}'],
    ['a NUL character in the query', '/api/tournaments?search=a%00', '{}'],
    ['a NUL character in the body', LOGIN, '{"a":[{"b":"x\\u0000"}]}'],
    ['half a surrogate pair in the body', LOGIN, '{"password":"x\\ud800"}'],
    ['broken JSON', LOGIN, '{'],
  ])('answers %s with 400', async (_what, path, body) => {
    const response = await post(path, body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it.each([
    ['charset', { 'Content-Type': 'application/json; charset=foo' }],
    ['encoding', { 'Content-Encoding': 'foo' }],
  ])('answers an unknown %s with 415', async (_what, headers) => {
    const response = await post(LOGIN, '{}', headers);

    expect(response.status).toBe(415);
    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('accepts emoji and deeply nested bodies', async () => {
    // Both get as far as the validation of the payload.
    const emoji = await post('/api/tournaments', '{"name":"\\ud83c\\udccf"}');
    const nested = await post('/api/tournaments', '['.repeat(40_000) + ']'.repeat(40_000));

    expect(emoji.status).toBe(422);
    expect(nested.status).toBe(422);
  });
});
