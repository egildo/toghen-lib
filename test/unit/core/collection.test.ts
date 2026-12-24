import { describe, it } from 'node:test';
import assert from 'node:assert';
import { Collection } from '../../../src/core/collection.js';
import { DesignToken, InvalidModeError, InvalidTokenError } from '../../../src/core/design-token.js';

describe('Collection', () => {
  it('writes a dot in its name as a hyphen, since a lookup path is split at dots', () => {
    assert.equal(new Collection('Kit 2.0').name, 'Kit 2-0');
    assert.equal(new Collection('a.b.c').name, 'a-b-c');
  });

  it('should correctly set and get a token', () => {
    const collection = new Collection('test');
    const token = new DesignToken('value', 'type');
    collection.setToken('group.token', token);

    const retrievedToken = collection.getToken('group.token');
    assert.deepStrictEqual(retrievedToken, token);
  });

  it('should validate token names', () => {
    const collection = new Collection('test');
    const token = new DesignToken('value', 'type');

    assert.throws(() => collection.setToken('$group.token', token), /Invalid token name/);
    assert.throws(() => collection.setToken('group.token{', token), /Invalid token name/);
  });

  it('holds $root as the token of its group, and nowhere else', () => {
    const c = new Collection('c');
    c.setToken('brand.$root', new DesignToken('a', 'x'));
    c.setToken('brand.light', new DesignToken('b', 'x'));
    assert.equal(c.getToken('brand.$root')!.$value, 'a');
    assert.equal(c.getNodeKind('brand.$root'), 'token');
    assert.equal(c.getNodeKind('brand'), 'group');
    assert.deepStrictEqual(c.getAllPaths(), ['brand.$root', 'brand.light']);
    assert.deepStrictEqual(c.childrenOf('brand')[0], { key: '$root', path: 'brand.$root', kind: 'token' });
    for (const path of ['$root', 'brand.$root.x', 'brand.$value']) {
      assert.throws(() => c.setToken(path, new DesignToken('c', 'x')), /Invalid token name/, path);
    }
    assert.throws(() => c.setGroupAttribute('brand', '$root', 'c'), /\$root is a token/);
    assert.throws(() => c.getGroupAttribute('brand', '$root'), /\$root is a token/);
    assert.throws(() => c.setToken('brand', new DesignToken('c', 'x')), /already a group/);
    c.setToken('brands', new DesignToken('d', 'x'));
    assert.deepStrictEqual(c.check().sameCssName, []);
    c.setToken('Brand', new DesignToken('e', 'x'));
    assert.deepStrictEqual(c.check().sameCssName, [{ name: '--brand', paths: ['brand.$root', 'Brand'] }]);
  });

  it('should handle multi-mode tokens', () => {
    const collection = new Collection('test', ['light', 'dark']);
    const lightToken = new DesignToken('light-value', 'type');
    const darkToken = new DesignToken('dark-value', 'type');

    collection.setToken('group.token', lightToken, 'light');
    collection.setToken('group.token', darkToken, 'dark');

    assert.deepStrictEqual(collection.getToken('group.token', 'light'), lightToken);
    assert.deepStrictEqual(collection.getToken('group.token', 'dark'), darkToken);
  });

  it('should handle single token for all modes', () => {
    const collection = new Collection('test', ['light', 'dark']);
    const token = new DesignToken('value', 'type');

    collection.setToken('group.token', token);

    assert.deepStrictEqual(collection.getToken('group.token', 'light'), token);
    assert.deepStrictEqual(collection.getToken('group.token', 'dark'), token);
  });

  it('should reject the old array-of-tokens mode encoding', () => {
    const collection = new Collection('test', ['light', 'dark']);
    const packed = new DesignToken([new DesignToken('light-value', 'type'), new DesignToken('dark-value', 'type')], 'type');

    assert.throws(() => collection.setToken('group.token', packed), /one value per mode/);
  });

  it('should not treat a real array value as per-mode values', () => {
    // The collision this rebuild removes: in a two-mode collection a
    // two-family stack used to be split, one family per mode.
    const collection = new Collection('test', ['light', 'dark']);
    const stack = ['Alpha', 'Beta'];
    collection.setToken('font.sans', new DesignToken(stack, 'fontFamily'));

    assert.deepStrictEqual(collection.getToken('font.sans', 'light')?.$value, stack);
    assert.deepStrictEqual(collection.getToken('font.sans', 'dark')?.$value, stack);
  });

  it('should accept an array longer than the mode count', () => {
    // Used to throw "Invalid number of mode values".
    const collection = new Collection('test', ['light', 'dark']);
    const stack = ['Alpha', 'Beta', 'Gamma', 'sans-serif'];

    assert.doesNotThrow(() => collection.setToken('font.sans', new DesignToken(stack, 'fontFamily')));
    assert.deepStrictEqual(collection.getToken('font.sans', 'dark')?.$value, stack);
  });

  it('should reject an undeclared mode instead of guessing', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setToken('bg', new DesignToken('#fff', 'color'), 'light');

    assert.throws(() => collection.getToken('bg', 'drak'), InvalidModeError);
    assert.throws(() => collection.getAllPaths('drak'), InvalidModeError);
    assert.throws(() => collection.setToken('bg', new DesignToken('x', 'color'), 'drak'), InvalidModeError);
  });

  it('should override a shared value for one mode only', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setToken('bg', new DesignToken('#ffffff', 'color'));
    collection.setToken('bg', new DesignToken('#1a1a1a', 'color'), 'dark');

    assert.strictEqual(collection.getToken('bg', 'light')?.$value.hex, '#ffffff');
    assert.strictEqual(collection.getToken('bg', 'dark')?.$value.hex, '#1a1a1a');
  });

  it('should list paths per mode', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setToken('shared', new DesignToken('x', 'string'));
    collection.setToken('lightOnly', new DesignToken('y', 'string'), 'light');

    assert.deepStrictEqual(collection.getAllPaths('light').sort(), ['lightOnly', 'shared']);
    assert.deepStrictEqual(collection.getAllPaths('dark'), ['shared']);
  });

  it('should report tokens missing a mode', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setToken('complete', new DesignToken('x', 'string'));
    collection.setToken('partial', new DesignToken('y', 'string'), 'light');

    assert.deepStrictEqual(collection.check().incomplete, [{ path: 'partial', missingModes: ['dark'] }]);
  });

  it('should validate declared modes', () => {
    assert.throws(() => new Collection('test', []), InvalidModeError);
    assert.throws(() => new Collection('test', ['light', 'light']), /duplicate mode/);
  });

  it('should not return a group as if it were a token', () => {
    const collection = new Collection('test');
    collection.setToken('group.token', new DesignToken('value', 'type'));

    // A group used to be returned verbatim, which
    // let a `{group}` alias resolve to undefined (W3C DTCG §7.1.1).
    assert.strictEqual(collection.getToken('group'), null);
  });

  it('should classify paths with getNodeKind', () => {
    const collection = new Collection('test');
    collection.setToken('group.token', new DesignToken('value', 'type'));

    assert.strictEqual(collection.getNodeKind('group.token'), 'token');
    assert.strictEqual(collection.getNodeKind('group'), 'group');
    assert.strictEqual(collection.getNodeKind('group.missing'), 'missing');
    assert.strictEqual(collection.getNodeKind('nowhere.at.all'), 'missing');
  });

  it('should refuse to nest a token underneath another token', () => {
    // DTCG (§5.2) forbids a node that is both. The walk used to step *into*
    // the token it found and write the new one as a property of that
    // DesignToken object — so it never appeared in getAllPaths(), never
    // resolved, and nothing was reported.
    const collection = new Collection('test');
    collection.setToken('color', new DesignToken('#0055cc', 'color'));

    assert.throws(() => collection.setToken('color.primary', new DesignToken('#0066dd', 'color')), /already a token/);
    assert.deepStrictEqual(collection.getAllPaths(), ['color']);
  });

  it('should refuse to replace a group with a token', () => {
    const collection = new Collection('test');
    collection.setToken('color.primary', new DesignToken('#0055cc', 'color'));

    assert.throws(() => collection.setToken('color', new DesignToken('#0066dd', 'color')), /already a group/);
    assert.deepStrictEqual(collection.getAllPaths(), ['color.primary']);
  });

  it('should keep an array $value intact in a single-mode collection', () => {
    // Guards the font-stack truncation regression: an array is real data
    // here, not a list of per-mode values.
    const collection = new Collection('test');
    const stack = ['Alpha', 'Beta', 'sans-serif'];
    collection.setToken('font.sans', new DesignToken(stack, 'fontFamily'));

    assert.deepStrictEqual(collection.getToken('font.sans')?.$value, stack);
  });
});

describe('Collection: a name the Object prototype holds is an ordinary name', () => {
  const RED = { colorSpace: 'srgb', components: [1, 0, 0] };
  const GAP = { value: 4, unit: 'px' };

  it('stores and finds a token under constructor, toString and __proto__, and pollutes nothing', () => {
    const collection = new Collection('test');
    collection.setToken('constructor.gap', new DesignToken(GAP, 'dimension'));
    collection.setToken('toString', new DesignToken(RED, 'color'));
    collection.setToken('__proto__.polluted', new DesignToken(GAP, 'dimension'));

    assert.deepStrictEqual(collection.getAllPaths(), ['constructor.gap', 'toString', '__proto__.polluted']);
    assert.deepStrictEqual(collection.getToken('constructor.gap')?.$value, GAP);
    assert.deepStrictEqual(collection.getToken('toString')?.$value, RED);
    assert.deepStrictEqual(collection.getToken('__proto__.polluted')?.$value, GAP);
    assert.strictEqual(collection.getNodeKind('valueOf'), 'missing');
    assert.strictEqual(collection.getToken('hasOwnProperty'), null);
    assert.strictEqual((Object as unknown as Record<string, unknown>).gap, undefined);
    assert.strictEqual(({} as Record<string, unknown>).polluted, undefined);
  });

  it('reads a part key the Object prototype holds as no part, and a vocabulary value of that name as a part', () => {
    const collection = new Collection('ui');
    collection.setGroupAttribute('', '$extensions', {
      'com.toghen': { css: { parts: { state: { hover: ':hover', toString: ':focus' } } } },
    });
    collection.setToken('button.constructor.color', new DesignToken(RED, 'color'));
    collection.setToken('button.toString.color', new DesignToken(RED, 'color'));

    assert.deepStrictEqual(collection.partsOf('button.constructor.color').parts, []);
    assert.deepStrictEqual(
      collection.partsOf('button.toString.color').parts.map((part) => [part.axis, part.key, part.spelling]),
      [['state', 'toString', ':focus']],
    );
  });
});

describe('Collection.check: two tokens with one CSS custom-property name', () => {
  it('reports the tokens that cssPropertyName spells alike, in document order', () => {
    const collection = new Collection('ds');
    const GAP = { value: 4, unit: 'px' };
    const RED = { colorSpace: 'srgb', components: [1, 0, 0] };
    collection.setToken('space.a.b', new DesignToken(GAP, 'dimension'));
    collection.setToken('space.a-b', new DesignToken(GAP, 'dimension'));
    collection.setToken('bgColor', new DesignToken(RED, 'color'));
    collection.setToken('bg-color', new DesignToken(RED, 'color'));
    collection.setToken('ink', new DesignToken(RED, 'color'));

    assert.deepStrictEqual(collection.check().sameCssName, [
      { name: '--space-a-b', paths: ['space.a.b', 'space.a-b'] },
      { name: '--bg-color', paths: ['bgColor', 'bg-color'] },
    ]);
  });
});

describe('Collection: the nits', () => {
  const GAP = { value: 4, unit: 'px' };

  it('refuses a path with an empty segment', () => {
    const collection = new Collection('test');
    for (const path of ['', 'a..b', '.a', 'a.']) {
      assert.throws(() => collection.setToken(path, new DesignToken(GAP, 'dimension')), InvalidTokenError, JSON.stringify(path));
    }
    assert.deepStrictEqual(collection.getAllPaths(), []);
  });

  it('refuses a group attribute on a path no token could have, and keeps nothing of it', () => {
    const collection = new Collection('test', ['light', 'dark']);
    assert.throws(() => collection.setGroupAttribute('a..b', '$type', 'dimension'), {
      name: 'InvalidTokenError',
      message: "Invalid token path 'a..b': a segment is empty.",
    });
    assert.throws(() => collection.setGroupAttribute('a.$x', '$type', 'dimension'), /Invalid token name: \$x/);
    assert.throws(() => collection.setGroupAttribute('a.{b}', '$type', 'dimension'), /Invalid token name: \{b\}/);
    assert.throws(() => collection.setGroupAttribute('a.b', '$type', 'dimension', 'drak'), InvalidModeError);
    assert.strictEqual(collection.getNodeKind('a'), 'missing');

    collection.setGroupAttribute('', '$description', 'The root is a group.');
    assert.strictEqual(collection.getGroupAttribute('', '$description'), 'The root is a group.');
  });

  it('finds nothing inside a token or a group attribute', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setToken('gap', new DesignToken(GAP, 'dimension'));
    collection.setToken('pad', new DesignToken(GAP, 'dimension'), 'dark');
    collection.setGroupAttribute('space', '$extensions', { 'com.example': { note: 'kept' } });
    for (const path of ['gap.$value', 'gap.$value.unit', 'gap.deepClone', 'pad.byMode', 'space.$extensions', 'space.$extensions.com']) {
      assert.strictEqual(collection.getNodeKind(path), 'missing', path);
    }
  });

  it('checks the mode a group attribute is read in, as every other read does', () => {
    const collection = new Collection('test', ['light', 'dark']);
    collection.setGroupAttribute('space', '$type', 'dimension');
    assert.strictEqual(collection.getGroupAttribute('space', '$type', 'dark'), 'dimension');
    assert.throws(() => collection.getGroupAttribute('space', '$type', 'drak'), InvalidModeError);
    assert.throws(() => collection.getGroupAttribute('nowhere', '$type', 'drak'), InvalidModeError);
  });
});
