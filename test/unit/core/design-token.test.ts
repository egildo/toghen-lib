import { describe, it } from 'node:test';
import assert from 'node:assert';
import { resolveTokenValue } from '../../../src/core/alias.js';
import { Collection } from '../../../src/core/collection.js';
import { DesignToken } from '../../../src/core/design-token.js';

describe('DesignToken', () => {
  it('should create a deeply immutable token', () => {
    const value = { a: 1, b: { c: 2 } };
    const token = new DesignToken(value, 'custom');

    assert.deepStrictEqual(token.$value, value);

    value.b.c = 3;
    assert.strictEqual(token.$value.b.c, 2, 'Original value mutation should not affect token');
  });
});

describe('DesignToken: safe sharing', () => {
  /** Changes a value in place; a frozen one refuses, which is as safe as a copy. */
  const tryToChange = (change: () => void) => {
    try {
      change();
    } catch {
      // refused: the value cannot be changed in place
    }
  };

  it('keeps neither its $value nor its $extensions by reference', () => {
    const value = { colorSpace: 'srgb', components: [1, 0, 0] };
    const extensions = { 'org.example': { note: 'kept' } };
    const token = new DesignToken(value, 'color', '', extensions);

    value.components[0] = 0;
    extensions['org.example'].note = 'changed';
    assert.deepStrictEqual(token.$value, { colorSpace: 'srgb', components: [1, 0, 0] });
    assert.deepStrictEqual(token.$extensions, { 'org.example': { note: 'kept' } });
  });

  it('cannot be changed through what it gives out', () => {
    const token = new DesignToken({ colorSpace: 'srgb', components: [1, 0, 0] }, 'color', '', { 'org.example': { note: 'kept' } });

    tryToChange(() => {
      token.$value.components[0] = 0;
    });
    tryToChange(() => {
      token.$extensions!['org.example'].note = 'changed';
    });
    assert.deepStrictEqual(token.$value, { colorSpace: 'srgb', components: [1, 0, 0] });
    assert.deepStrictEqual(token.$extensions, { 'org.example': { note: 'kept' } });
  });

  it('keeps a key of any name, and takes a value with no prototype', () => {
    const named = { hasOwnProperty: 1, constructor: 2, toString: 3 };
    const token = new DesignToken(named, 'object', '', named);
    assert.deepStrictEqual(token.$value, named);
    assert.deepStrictEqual(token.$extensions, named);

    const bare = Object.assign(Object.create(null), { a: { b: 1 } });
    assert.deepStrictEqual(new DesignToken(bare, 'object').$value, { a: { b: 1 } });
  });

  it('keeps a __proto__ key as a key, never as the prototype of what it stores', () => {
    const written = JSON.parse('{ "__proto__": { "a": 1 }, "b": 2 }');
    const token = new DesignToken(written, 'object', '', written);
    for (const stored of [token.$value, token.$extensions]) {
      assert.deepStrictEqual(Object.keys(stored), ['__proto__', 'b']);
      assert.strictEqual(Object.getPrototypeOf(stored), Object.prototype);
    }
    const c = new Collection('ds');
    c.setToken('raw', token);
    const resolved = resolveTokenValue(token, c, 'default', 'raw') as object;
    assert.strictEqual(JSON.stringify(resolved), '{"__proto__":{"a":1},"b":2}');
  });
});
