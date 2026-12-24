/**
 * What a group inherits by `$extends`, and a `$ref` in place of a group or a token. Synthetic tokens in the W3C
 * structured shapes. Every value is asked both ways, of a build and of `valueAt()`: the two read the document apart.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Resolver } from '../../../src/resolver/resolver.js';
import type { ResolverDocument } from '../../../src/resolver/types.js';

const px = (value: number) => ({ value, unit: 'px' });
const srgb = (...components: number[]) => ({ colorSpace: 'srgb', components });

/** A document of one set, and a theme whose dark context holds what it is given. */
const of = (base: object, dark: object = {}, light: object = {}) =>
  new Resolver({
    version: '2025-11-01',
    name: 'ds',
    sets: { base: { sources: [base] } },
    modifiers: { theme: { default: 'light', contexts: { light: [light], dark: [dark] } } },
    resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }],
  } as ResolverDocument);

/** The value of a token in both contexts, the same from a build and from valueAt(). */
const values = (r: Resolver, path: string) => {
  const system = r.resolveContextsToDesignSystem();
  return ['light', 'dark'].map((theme) => {
    const value = system.resolveValue(`ds.${path}`, theme);
    assert.deepEqual(r.valueAt(path, { theme }), value, `${path} in ${theme}`);
    return value;
  });
};
const paths = (r: Resolver, mode?: string) => r.resolveContextsToDesignSystem().getCollection('ds')!.getAllPaths(mode);

const BUTTON = {
  button: {
    $type: 'dimension',
    $description: 'A button',
    pad: { $value: px(8) },
    gap: { $value: px(4) },
    hover: { gap: { $value: px(5) } },
  },
};

describe('$extends', () => {
  it('gives a group the tokens of another, which keep following it in every context', () => {
    const r = of({ ...BUTTON, small: { $extends: '{button}', pad: { $value: px(2) } } }, { button: { gap: { $value: px(40) } } });
    assert.deepEqual(
      paths(r).filter((path) => path.startsWith('small')),
      ['small.pad', 'small.gap', 'small.hover.gap'],
      'its own first',
    );
    assert.deepEqual(values(r, 'small.pad'), [px(2), px(2)]);
    assert.deepEqual(values(r, 'small.gap'), [px(4), px(40)]);
    assert.deepEqual(values(r, 'small.hover.gap'), [px(5), px(5)]);
  });

  it('keeps an inherited token as a whole reference to the one it comes from, with its metadata', () => {
    const gap = {
      $type: 'dimension',
      $value: px(4),
      $description: 'Between',
      $deprecated: true,
      $extensions: { 'org.example': { step: 1 } },
    };
    const r = of({ button: { gap }, small: { $extends: '{button}' } }, { button: { gap: { $value: px(40) } } });
    assert.deepEqual(r.resolve().small, { gap: { ...gap, $value: '{button.gap}' } });
    const system = r.resolveContextsToDesignSystem();
    assert.deepEqual(
      system.referencesOf('ds.small.gap').map(({ to }) => to),
      ['ds.button.gap'],
    );
    assert.equal(system.resolveToken('ds.small.gap')!.$description, 'Between');
    assert.deepEqual(r.dependsOn('small.gap'), { direct: [], through: ['theme'] });
    const chain = r.contextsOf('small.gap').chains.$value;
    assert.deepEqual(chain, { property: '$value', links: [], base: '{button.gap}', holes: [] });
    const check = system.getCollection('ds')!.check();
    assert.deepEqual(Object.values(check).flat(), [], 'nothing is wrong with it');
  });

  it('takes the metadata the token has by default, not what a context says', () => {
    const r = of(
      { a: { x: { $type: 'dimension', $value: px(1), $description: 'plain' } }, b: { $extends: '{a}' } },
      { a: { x: { $description: 'dark' } } },
    );
    for (const theme of ['light', 'dark']) assert.equal(r.resolve({ theme }).b.x.$description, 'plain');
  });

  it('lets a value given in one context win there only, read by the inherited type', () => {
    const r = of({ ...BUTTON, small: { $extends: '{button}' } }, { small: { hover: { gap: { $value: '50px' } } } });
    assert.deepEqual(values(r, 'small.hover.gap'), [px(5), px(50)]);
    assert.deepEqual(r.contextsOf('small.hover.gap').chains.$value!.links[0].steps, {
      light: { value: '{button.hover.gap}', base: true },
      dark: { value: px(50) },
    });
  });

  it('gives a token of its own nothing of the inherited one but its type', () => {
    const r = of({
      all: { $type: 'dimension', button: { gap: { $value: px(4), $description: 'Between', $extensions: { 'org.example': {} } } } },
      small: { $extends: '{all.button}', gap: { $value: '2px' } },
    });
    assert.deepEqual(r.resolve().small.gap, { $type: 'dimension', $value: '2px' });
    assert.deepEqual(values(r, 'small.gap'), [px(2), px(2)]);
  });

  it('takes what a local token leaves out of itself: one with only a $description keeps the inherited value', () => {
    const r = of({ ...BUTTON, small: { $extends: '{button}', gap: { $description: 'Tight' } }, tiny: { $extends: '{small}' } });
    assert.deepEqual(values(r, 'small.gap'), [px(4), px(4)]);
    assert.equal(r.resolve().small.gap.$description, 'Tight');
    assert.deepEqual(values(r, 'tiny.gap'), [px(4), px(4)]);
  });

  it('brings the attributes of the group and of the groups in it, a local one winning', () => {
    const parts = { 'com.toghen': { css: { parts: { state: { hover: ':hover' } } } } };
    const r = of({
      button: {
        $type: 'dimension',
        $description: 'A button',
        $extensions: parts,
        gap: { $value: px(4) },
        hover: { $description: 'Hovered', gap: { $value: px(5) } },
      },
      small: { $extends: '{button}', $description: 'A small one', $extensions: { 'org.example': { a: 1 } } },
    });
    const c = r.resolveContextsToDesignSystem().getCollection('ds')!;
    assert.equal(c.getGroupAttribute('small', '$description'), 'A small one');
    assert.equal(c.getGroupAttribute('small.hover', '$description'), 'Hovered');
    assert.deepEqual(c.getGroupAttribute('small', '$extensions'), { ...parts, 'org.example': { a: 1 } });
    assert.equal(c.partsOf('small.hover.gap').parts[0].twin, 'small.gap');
    assert.deepEqual(r.contextsOf('small.gap').nonFactorable, []);
  });

  it('brings its type before the one at the root of a source, in every context', () => {
    // Format 6.7.3: the resolved group's own type, after extension, comes before a parent's.
    const button = { $type: 'dimension', gap: { $value: px(4) } };
    for (const small of [{ $extends: '{button}' }, { $ref: '#/button' }]) {
      const r = of({ $type: 'color', button, small: { ...small, pad: { $value: px(2) } }, ink: { $value: srgb(0, 0, 0) } });
      assert.deepEqual(values(r, 'small.pad'), [px(2), px(2)]);
      assert.deepEqual(values(r, 'small.gap'), [px(4), px(4)]);
      assert.equal(r.resolve().small.$type, 'dimension');
      assert.equal(r.resolve().ink.$type, 'color');
    }
    // Through a chain, and where the type at the root is that of a context.
    const r = of(
      { button, small: { $extends: '{button}' }, tiny: { $extends: '{small}' } },
      { $type: 'color', tiny: { pad: { $value: px(1) } }, ink: { $value: srgb(0, 0, 0) } },
    );
    assert.deepEqual(r.valueAt('tiny.pad', { theme: 'dark' }), px(1));
    assert.deepEqual(r.resolveToDesignSystem({ theme: 'dark' }).resolveValue('ds.tiny.pad'), px(1));
    assert.deepEqual(r.contextsOf('tiny.pad').chains.$type, undefined);
  });

  it('lets the type at the root of a source stand where the other group states none, and the one the group states before both', () => {
    const gap = { $type: 'dimension', $value: px(4) };
    const none = of({ $type: 'color', button: { gap }, small: { $extends: '{button}', ink: { $value: srgb(0, 0, 0) } } });
    assert.deepEqual(values(none, 'small.ink'), [srgb(0, 0, 0), srgb(0, 0, 0)]);
    assert.equal(none.resolve().small.$type, 'color');
    const own = of(
      { button: { $type: 'dimension', gap }, small: { $type: 'number', $extends: '{button}' } },
      { $type: 'color', small: { ratio: { $value: 2 } } },
    );
    assert.equal(own.resolve({ theme: 'dark' }).small.$type, 'number');
    assert.equal(own.valueAt('small.ratio', { theme: 'dark' }), 2);
  });

  describe('a group with another type than the one it extends', () => {
    const listed = (r: Resolver) => r.resolveContextsToDesignSystem().getCollection('ds')!.check().mismatchedTypes;
    const button = { $type: 'dimension', gap: { $value: px(4) } };
    const ink = { $value: srgb(0, 0, 0) };

    it('is listed with both groups and both types, and loads', () => {
      const r = of({ button, small: { $type: 'color', $extends: '{button}', ink }, alike: { $type: 'dimension', $ref: '#/button' } });
      assert.deepEqual(listed(r), [{ path: 'small', type: 'color', extends: 'button', extendsType: 'dimension' }]);
      assert.deepEqual(values(r, 'small.ink'), [srgb(0, 0, 0), srgb(0, 0, 0)]);
      assert.deepEqual(values(r, 'small.gap'), [px(4), px(4)]);
      const { mismatchedTypes, ...rest } = r.resolveAllToDesignSystem().getCollection('ds')!.check();
      assert.equal(mismatchedTypes.length, 1);
      assert.deepEqual(Object.values(rest).flat(), []);
    });

    it('is found through a chain, in document order, and in a group the other gives', () => {
      const r = of({
        last: { $type: 'number', $extends: '{middle}' },
        small: { $extends: '{button}', hover: { $type: 'color', ink } },
        middle: { $extends: '{button}' },
        button: { ...button, hover: { gap: { $value: px(5) } } },
      });
      assert.deepEqual(listed(r), [
        { path: 'last', type: 'number', extends: 'middle', extendsType: 'dimension' },
        { path: 'small.hover', type: 'color', extends: 'button.hover', extendsType: 'dimension' },
      ]);
    });

    it('reads the type of the other group from above it, up to the root of its source', () => {
      const small = { $type: 'color', $extends: '{all.button}', ink };
      const { $type, ...untyped } = button;
      const row = { path: 'small', type: 'color', extends: 'all.button', extendsType: 'dimension' };
      assert.deepEqual(listed(of({ all: { $type, button: untyped }, small })), [row]);
      assert.deepEqual(listed(of({ $type, all: { button: untyped }, small })), [row]);
    });

    it('is found where one context states the type', () => {
      assert.deepEqual(listed(of({ button, small: { $extends: '{button}' } }, { small: { $type: 'color', ink } })), [
        { path: 'small', type: 'color', extends: 'button', extendsType: 'dimension' },
      ]);
    });

    it('is compared by the types with every modifier at its default', () => {
      const small = { $type: 'dimension', $extends: '{button}' };
      assert.deepEqual(listed(of({ button, small }, { small: { $type: 'color', ink } })), []);
      assert.deepEqual(listed(of({ button, small: { ...small, $type: 'color' } }, { small: { $type: 'dimension' } })), [
        { path: 'small', type: 'color', extends: 'button', extendsType: 'dimension' },
      ]);
    });

    it('is listed in an answer of its own, which the caller may change', () => {
      const collection = of({ button, small: { $type: 'color', $extends: '{button}' } })
        .resolveContextsToDesignSystem()
        .getCollection('ds')!;
      const first = collection.check().mismatchedTypes;
      const kept = structuredClone(first);
      first[0]!.path = 'other';
      first.pop();
      assert.deepEqual(collection.check().mismatchedTypes, kept);
      assert.equal(kept.length, 1);
    });

    it('is not one that only stands under another type, nor a token', () => {
      const { $type, ...untyped } = button;
      assert.deepEqual(listed(of({ $type: 'color', button, small: { $extends: '{button}' }, ink })), []);
      assert.deepEqual(listed(of({ $type: 'color', all: { $type, button: untyped }, small: { $extends: '{all.button}', ink } })), []);
      assert.deepEqual(listed(of({ button, wrap: { $type: 'color', small: { $extends: '{button}' } } })), []);
      assert.deepEqual(listed(of({ button, small: { $extends: '{button}', gap: { $type: 'color', ...ink } } })), []);
      assert.deepEqual(listed(of({ button, small: { $extends: '{button}', gap: { $type: 'color' } } })), []);
      assert.deepEqual(listed(of({ button, untyped: { ink: { $type: 'color', ...ink } }, small: { $type, $extends: '{untyped}' } })), []);
    });
  });

  it('works through a chain, in any order of writing, and by a pointer', () => {
    const r = of(
      { a: { $extends: '{b}' }, b: { $extends: '#/c' }, c: { $type: 'dimension', q: { $value: px(3) } } },
      { c: { q: { $value: px(6) } } },
    );
    assert.deepEqual(values(r, 'a.q'), [px(3), px(6)]);
    assert.equal(r.resolveToDesignSystem().referencesOf('ds.a.q')[0].to, 'ds.b.q');
  });

  it('gives a token only where the one it comes from has a value', () => {
    const r = of({ a: { $extends: '{b}' }, b: { $type: 'dimension', k: { $value: px(1) } } }, { b: { only: { $value: px(9) } } });
    assert.deepEqual(paths(r), ['a.k', 'b.k']);
    assert.deepEqual(paths(r, 'dark').sort(), ['a.k', 'a.only', 'b.k', 'b.only']);
    assert.deepEqual(r.valueAt('a.only', { theme: 'dark' }), px(9));
    assert.throws(() => r.valueAt('a.only'), /b\.only/);
    assert.deepEqual(
      r
        .resolveContextsToDesignSystem()
        .getCollection('ds')!
        .check()
        .incomplete.map(({ path }) => path)
        .sort(),
      ['a.only', 'b.only'],
    );
  });

  it('lets a local token win over an inherited group, and a local group over an inherited token', () => {
    const r = of({
      b: { $type: 'dimension', x: { y: { $value: px(1) } }, z: { $value: px(2) } },
      a: { $extends: '{b}', x: { $type: 'dimension', $value: px(3) }, z: { w: { $type: 'dimension', $value: px(4) } } },
    });
    assert.deepEqual(
      paths(r).filter((path) => path.startsWith('a')),
      ['a.x', 'a.z.w'],
    );
  });

  it('refuses no token of its own for a name the other group only describes', () => {
    const one = { $type: 'dimension', $value: px(1) };
    const r = of({ b: { x: { $description: 'none yet' }, y: one }, a: { $extends: '{b}' } }, { a: { x: one } });
    assert.deepEqual(paths(r, 'dark').sort(), ['a.x', 'a.y', 'b.y']);
  });

  it('takes the nearer of two groups that give one token', () => {
    const one = (n: number) => ({ $type: 'dimension', $value: px(n) });
    const r = of({ q: { x: { t: one(1), u: one(2) } }, t: { t: one(3) }, p: { $extends: '{q}', x: { $extends: '{t}' } } });
    assert.deepEqual(values(r, 'p.x.t'), [px(3), px(3)]);
    assert.deepEqual(values(r, 'p.x.u'), [px(2), px(2)]);
  });

  it('takes the nearer of two groups also when it is in the group that takes the farther', () => {
    const one = (n: number) => ({ $type: 'dimension', $value: px(n) });
    const button = { rest: { bg: one(1) }, hover: { bg: one(2), fg: one(3) } };
    const r = of({ button, danger: { $extends: '{button}', rest: { bg: one(4) }, hover: { $extends: '{danger.rest}' } } });
    assert.deepEqual(values(r, 'danger.hover.bg'), [px(4), px(4)]);
    assert.deepEqual(values(r, 'danger.hover.fg'), [px(3), px(3)]);
  });

  it('takes the attributes of the nearer of two groups', () => {
    const r = of({
      q: { x: { $type: 'color', $description: 'q', $extensions: { 'org.example': { a: 1, b: 1 } }, u: { $value: srgb(0, 0, 1) } } },
      t: { $type: 'dimension', $description: 't', $extensions: { 'org.example': { a: 2 } }, t: { $value: px(3) } },
      p: { $extends: '{q}', x: { $extends: '{t}', own: { $value: '4px' } } },
    });
    const { $description, $extensions } = r.resolve().p.x;
    assert.deepEqual([$description, $extensions], ['t', { 'org.example': { a: 2, b: 1 } }]);
    assert.deepEqual(values(r, 'p.x.own'), [px(4), px(4)]);
    assert.deepEqual(values(r, 'p.x.u')[0], srgb(0, 0, 1));
  });

  it('is read when it is said alike in every context of one modifier', () => {
    const said = { a: { $extends: '{b}' } };
    const r = of({ b: { $type: 'dimension', x: { $value: px(1) } } }, said, said);
    assert.deepEqual(values(r, 'a.x'), [px(1), px(1)]);
  });

  it('takes names every object has as names', () => {
    const base = JSON.parse(
      '{"__proto__":{"$type":"dimension","constructor":{"$value":{"value":1,"unit":"px"}}},"toString":{"$extends":"{__proto__}"}}',
    );
    assert.deepEqual(values(of(base), 'toString.constructor'), [px(1), px(1)]);
    assert.equal(({} as any).constructor, Object);
  });

  describe('refuses, by name, at the first question', () => {
    const X = { x: { $type: 'dimension', $value: px(1) } };
    const REFUSED: Array<[what: string, name: string, message: RegExp, base: object, dark?: object]> = [
      ['a cycle', 'CircularReferenceError', /a -> b -> a/, { a: { $extends: '{b}' }, b: { $extends: '{a}' } }],
      ['a group that extends itself', 'CircularReferenceError', /"a" .*itself/, { a: { $extends: '{a}', ...X } }],
      [
        'one that extends a group that holds it',
        'CircularReferenceError',
        /"a\.b" .*"a", which holds it/,
        { a: { b: { $extends: '{a}' }, ...X } },
      ],
      ['a target there is none of', 'InvalidReferenceError', /"a".*"\{zz\}" names nothing/, { a: { $extends: '{zz}' } }],
      ['a token', 'InvalidReferenceError', /"a".*"\{x\}" names a token/, { a: { $extends: '{x}' }, ...X }],
      ['a name with no braces', 'InvalidReferenceError', /"a": \$extends "b".*\{group\}/, { a: { $extends: 'b' }, b: X }],
      ['something that is no string', 'InvalidReferenceError', /"a": \$extends 5/, { a: { $extends: 5 } }],
      ['a pointer to another file', 'InvalidReferenceError', /"a": \$ref "x\.json#\/a".*this document/, { a: { $ref: 'x.json#/a' } }],
      ['a pointer into a value', 'InvalidReferenceError', /"a": \$ref "#\/x\/\$value"/, { a: { $ref: '#/x/$value' }, ...X }],
      ['one at the root of a source', 'InvalidReferenceError', /root/, { $extends: '{b}', b: X }],
      ['one said in one context only', 'InvalidReferenceError', /"a" .*every context/, { a: {}, b: X }, { a: { $extends: '{b}' } }],
      [
        'one that is another in a context',
        'InvalidReferenceError',
        /"a" .*every context/,
        { a: { $extends: '{b}' }, b: X, c: X },
        { a: { $extends: '{c}' } },
      ],
      ['a $ref of one context that names nothing', 'InvalidReferenceError', /"x".*"#\/zz" names nothing/, X, { x: { $ref: '#/zz' } }],
      [
        'a $extends beside a $ref',
        'InvalidReferenceError',
        /"a".*\$extends and a \$ref/,
        { a: { $extends: '{b}', $ref: '#/c' }, b: X, c: X },
      ],
      [
        'a token of the source that is a group in another context',
        'InvalidReferenceError',
        /"a\.g" .*token in some contexts and a group in others/,
        { a: { $extends: '{b}' }, b: { g: { y: X.x } } },
        { b: { g: X.x } },
      ],
      [
        'an inherited group that is a token of its own in one context',
        'InvalidReferenceError',
        /"a\.g" .*token in some contexts and a group in others/,
        { a: { $extends: '{b}' }, b: { g: { y: X.x } }, ...X },
        { a: { g: X.x } },
      ],
      [
        'an inherited token that is a group of its own in one context',
        'InvalidReferenceError',
        /"a\.g" .*token in some contexts and a group in others/,
        { a: { $extends: '{b}' }, b: { g: X.x }, ...X },
        { a: { g: { y: X.x } } },
      ],
      ['a $root that names a group', 'InvalidReferenceError', /"a\.\$root".*group/, { a: { $root: { $ref: '#/b' } }, b: X }],
    ];
    for (const [what, name, message, base, dark] of REFUSED) {
      it(what, () => {
        const r = of(base, dark);
        for (const ask of [() => r.resolve(), () => r.resolveContextsToDesignSystem(), () => r.valueAt('x'), () => r.contextsOf('x')])
          assert.throws(ask, { name, message });
      });
    }
  });
});

describe('a $ref in place of a token or a group', () => {
  const COLOR = {
    color: { a: { $type: 'color', $description: 'A', $value: srgb(0, 0, 1) }, b: { $type: 'color', $value: srgb(1, 0, 0) } },
  };

  it('is a whole reference to the token, with its metadata, and what is written beside it wins', () => {
    const r = of({ ...COLOR, x: { $ref: '#/color/a' }, y: { $ref: '#/color/a', $description: 'Y' } });
    assert.deepEqual(r.resolve().x, { $type: 'color', $description: 'A', $value: '{color.a}' });
    assert.equal(r.resolve().y.$description, 'Y');
    assert.deepEqual(values(r, 'x'), [srgb(0, 0, 1), srgb(0, 0, 1)]);
  });

  it('may name another token in a context, or stand beside a value in another', () => {
    const r = of(
      { ...COLOR, x: { $ref: '#/color/a' }, y: { $type: 'color', $value: srgb(0, 1, 0) } },
      { x: { $ref: '#/color/b' }, y: { $ref: '#/color/a' } },
    );
    assert.deepEqual(values(r, 'x'), [srgb(0, 0, 1), srgb(1, 0, 0)]);
    assert.deepEqual(values(r, 'y'), [srgb(0, 1, 0), srgb(0, 0, 1)]);
    assert.deepEqual(r.dependsOn('x'), { direct: ['theme'], through: [] });
  });

  it('replaces the value an earlier source of the same set or context gives', () => {
    const y = { $type: 'color', $value: srgb(0, 1, 0) };
    const sources = [COLOR, { y, z: { $type: 'dimension', $value: px(1), $description: 'Z' } }, { z: { $ref: '#/color/a' } }];
    const r = new Resolver({
      version: '2025-11-01',
      name: 'ds',
      resolutionOrder: [
        { type: 'set', name: 'base', sources },
        { type: 'modifier', name: 'theme', default: 'light', contexts: { light: [], dark: [{ y }, { y: { $ref: '#/color/b' } }] } },
      ],
    });
    assert.deepEqual(values(r, 'y'), [srgb(0, 1, 0), srgb(1, 0, 0)]);
    assert.deepEqual(values(r, 'z'), [srgb(0, 0, 1), srgb(0, 0, 1)]);
    assert.equal(r.resolve().z.$description, 'Z');
  });

  it('may name a token of a group that extends the one it stands in: no group extends itself', () => {
    const r = of({
      base: { accent: { $ref: '#/theme/x' } },
      theme: { $extends: '{base}', x: { $type: 'dimension', $value: px(1) } },
    });
    assert.deepEqual(values(r, 'base.accent'), [px(1), px(1)]);
    assert.deepEqual(values(r, 'theme.accent'), [px(1), px(1)]);
  });

  it('leaves the tokens beside one that names a group the type at the root of their source', () => {
    const r = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [
        { type: 'set', name: 'a', sources: [{ a: { p: { $type: 'dimension', $value: px(1) } } }] },
        { type: 'set', name: 'b', sources: [{ $type: 'dimension', b: { $ref: '#/a', y: { $value: '4px' } } }] },
      ],
    });
    assert.deepEqual(r.valueAt('b.y'), px(4));
  });

  it('is what $extends is, in place of a group, and may name an inherited token', () => {
    const r = of({ a: { $ref: '#/color' }, ...COLOR, x: { $ref: '#/a/b' } }, { color: { b: { $value: srgb(0, 0, 0) } } });
    assert.deepEqual(values(r, 'a.b'), [srgb(1, 0, 0), srgb(0, 0, 0)]);
    assert.deepEqual(values(r, 'x'), [srgb(1, 0, 0), srgb(0, 0, 0)]);
  });

  it('reads the escapes of a pointer', () => {
    const r = of({
      'a/b': { 'c d': { $type: 'dimension', $value: px(1) }, '50%': { $type: 'dimension', $value: px(2) } },
      x: { $ref: '#/a~1b/c%20d' },
      y: { $ref: '#/a~1b/50%' },
    });
    assert.deepEqual(values(r, 'x')[0], px(1));
    assert.deepEqual(values(r, 'y')[0], px(2));
  });

  it('stays refused inside a $value', () => {
    const r = of({ ...COLOR, x: { $type: 'color', $value: { $ref: '#/color/a' } } });
    assert.throws(() => r.valueAt('x'), { name: 'UnresolvableReferenceError', message: /is not supported yet/ });
  });
});

describe('$root', () => {
  const BRAND = { color: { $type: 'color', brand: { $root: { $value: srgb(0, 0, 1) }, light: { $value: srgb(0, 0, 0.5) } } } };

  it('is a token of its group, by a path and a reference that keep it, and has the CSS name of the group', () => {
    const r = of({ ...BRAND, link: { $value: '{color.brand.$root}' } }, { color: { brand: { $root: { $value: srgb(1, 0, 0) } } } });
    const system = r.resolveContextsToDesignSystem();
    assert.deepEqual(paths(r), ['color.brand.$root', 'color.brand.light', 'link']);
    for (const path of ['color.brand.$root', 'link']) assert.deepEqual(values(r, path), [srgb(0, 0, 1), srgb(1, 0, 0)]);
    assert.equal(system.resolveToken('ds.link')!.$type, 'color');
    assert.equal(system.cssPropertyNameOf('color.brand.$root'), '--color-brand');
    assert.deepEqual(r.dependsOn('link'), { direct: [], through: ['theme'] });
  });

  it('takes a $description alone from a context, as any token does, and no name in it', () => {
    const r = of(BRAND, { color: { brand: { $root: { $description: 'dark' } } } });
    assert.equal(r.resolve({ theme: 'dark' }).color.brand.$root.$description, 'dark');
    assert.throws(() => of({ a: { $root: { x: { $type: 'dimension', $value: px(1) } } } }), /"a\.\$root" is a group/);
  });

  it('is not what the group names: the error says how to write it', () => {
    const r = of({ ...BRAND, link: { $type: 'color', $value: '{color.brand}' } });
    assert.throws(() => r.resolveToDesignSystem().resolveValue('ds.link'), /is a group.*\{color\.brand\.\$root\}/);
  });

  it('is inherited, and named by a pointer', () => {
    const r = of({ ...BRAND, accent: { $extends: '{color.brand}' }, x: { $ref: '#/color/brand/$root' } });
    assert.deepEqual(values(r, 'accent.$root'), [srgb(0, 0, 1), srgb(0, 0, 1)]);
    assert.deepEqual(values(r, 'x'), [srgb(0, 0, 1), srgb(0, 0, 1)]);
  });

  it('is answered for at a generated path too', () => {
    const root = (n: number) => ({ a: { $type: 'dimension', $root: { $value: px(n) } } });
    const two = (name: string, n: number) => ({ type: 'modifier' as const, name, default: 'off', contexts: { off: [], on: [root(n)] } });
    const r = new Resolver({
      version: '2025-11-01',
      resolutionOrder: [{ type: 'set', name: 's', sources: [root(1)] }, two('m', 2), two('n', 3)],
    });
    assert.deepEqual(r.contextsOf('a.$root').generated, [{ path: 'a.$root~m', of: 'a.$root', modifier: 'm' }]);
    assert.deepEqual(r.valueAt('a.$root~m', { m: 'on' }), px(2));
  });
});
