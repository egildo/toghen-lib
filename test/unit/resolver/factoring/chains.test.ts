/**
 * Fixed cases for Resolver.dependsOn / contextsOf / valueAt, in the W3C
 * structured shapes ({colorSpace,components}, {value,unit}, fontFamily arrays).
 * Expected values are written by hand, not recomputed.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Resolver } from '../../../../src/resolver/resolver.js';
import { InvalidInputError, InvalidReferenceError } from '../../../../src/resolver/errors.js';
import {
  CircularReferenceError,
  InvalidTokenError,
  PathNotFoundError,
  UnresolvableReferenceError,
} from '../../../../src/core/design-token.js';
import { doc, mod, px, set, srgb, tok } from './fixtures.js';

describe('description-only override', () => {
  const r = new Resolver(
    doc([
      set('base', tok('color.bg', { $value: srgb(1, 1, 1), $type: 'color' })),
      mod('scheme', { light: [{}], dark: [tok('color.bg', { $description: 'on dark' })] }, 'light'),
    ]),
  );
  it('leaves $value without links and gives $description its own chain', () => {
    const c = r.contextsOf('color.bg');
    assert.deepEqual(c.nonFactorable, []);
    assert.deepEqual(c.chains.$value, { property: '$value', links: [], base: srgb(1, 1, 1), holes: [] });
    assert.deepEqual(c.chains.$description?.links, [
      { modifier: 'scheme', path: 'color.bg', steps: { light: { hole: true }, dark: { value: 'on dark' } } },
    ]);
    assert.deepEqual(c.generated, []);
  });
  it('keeps the value in the dark context', () => {
    assert.deepEqual(r.valueAt('color.bg', { scheme: 'dark' }), srgb(1, 1, 1));
  });
});

describe('a $value a context gives', () => {
  const card = { offsetX: px(0), offsetY: px(2), blur: px(4), color: srgb(0, 0, 0) };
  const under = (type: string, base: unknown, over: unknown) =>
    new Resolver(
      doc([
        set('base', tok('t.x', { $value: base, $type: type })),
        mod('m', { plain: [{}], other: [tok('t.x', { $value: over })] }, 'plain'),
      ]),
    );

  it('replaces the one beneath whole: a colour keeps neither the alpha nor the hex it had', () => {
    const r = under('color', { ...srgb(1, 1, 1), alpha: 0.5, hex: '#ffffff' }, srgb(0, 0, 0));
    assert.deepEqual((r.resolve({ m: 'other' }) as any).t.x.$value, srgb(0, 0, 0));
    assert.deepEqual(r.valueAt('t.x', { m: 'other' }), srgb(0, 0, 0));
    const c = r.contextsOf('t.x');
    assert.deepEqual(c.nonFactorable, []);
    assert.deepEqual(c.chains.$value!.links[0].steps.other, { value: srgb(0, 0, 0) });
    assert.deepEqual(r.dependsOn('t.x'), { direct: ['m'], through: [] });
  });

  it('replaces a gradient written as an object whole', () => {
    const stops = [
      { color: srgb(1, 0, 0), position: 0 },
      { color: srgb(0, 0, 1), position: 1 },
    ];
    const r = under('gradient', { kind: 'linear', angle: 90, stops }, { kind: 'linear', stops });
    assert.deepEqual((r.resolve({ m: 'other' }) as any).t.x.$value, { kind: 'linear', stops });
  });

  it('is refused when it gives only part of one, and the message names the member', () => {
    const shadow = under('shadow', card, { blur: px(12) });
    assert.throws(() => shadow.valueAt('t.x', { m: 'other' }), /color is required/);
    assert.throws(() => shadow.contextsOf('t.x'), /color is required/);
    assert.throws(() => shadow.resolveContextsToDesignSystem(), /color is required/);
    assert.deepEqual((shadow.valueAt('t.x') as any).blur, px(4));
    assert.throws(() => under('dimension', px(16), { unit: 'rem' }).valueAt('t.x', { m: 'other' }), /value must be a finite number/);
  });
});

describe('$extensions a context gives in part', () => {
  const vendor = (o: object) => ({ $extensions: { 'org.example': o } });
  const r = new Resolver(
    doc([
      set('base', tok('space.md', { $value: px(16), $type: 'dimension', ...vendor({ step: 1, note: 'base' }) })),
      mod('density', { regular: [{}], rem: [tok('space.md', { $value: px(1, 'rem'), ...vendor({ step: 2 }) })] }, 'regular'),
    ]),
  );
  it('still merge, and are reported, not factored', () => {
    assert.deepEqual((r.resolve({ density: 'rem' }) as any).space.md.$extensions, { 'org.example': { step: 2, note: 'base' } });
    const c = r.contextsOf('space.md');
    assert.equal(c.chains.$extensions, undefined);
    assert.equal(c.nonFactorable.length, 1);
    assert.deepEqual(
      { ...c.nonFactorable[0], detail: '' },
      {
        path: 'space.md',
        property: '$extensions',
        reason: 'partial-composite',
        involved: [{ entry: 'base' }, { entry: 'density', context: 'rem' }],
        detail: '',
      },
    );
    assert.ok(c.nonFactorable[0].detail.length > 0);
  });
  it('leave the $value its chain', () => {
    assert.deepEqual(r.contextsOf('space.md').chains.$value!.links[0].steps, {
      regular: { value: px(16), base: true },
      rem: { value: px(1, 'rem') },
    });
    assert.deepEqual(r.valueAt('space.md', { density: 'rem' }), px(1, 'rem'));
  });

  const under = (later: Record<string, object[]>) =>
    new Resolver(
      doc([
        set('base', tok('space.md', { $value: px(16), ...vendor({ step: 1, note: 'base' }) })),
        mod('a', { x: [{}], y: [tok('space.md', vendor({ step: 2 }))] }, 'x'),
        mod('b', later, 'p'),
      ]),
    );
  it('are reported when a later modifier defines them in one context only', () => {
    const c = under({ p: [tok('space.md', vendor({ step: 3, note: 'p' }))], q: [{}] }).contextsOf('space.md');
    assert.equal(c.nonFactorable.length, 1);
    assert.deepEqual(c.nonFactorable[0].involved, [{ entry: 'base' }, { entry: 'a', context: 'y' }]);
  });
  it('are not reported when a later modifier defines them whole in every context', () => {
    const whole = (note: string) => [tok('space.md', vendor({ step: 3, note }))];
    assert.deepEqual(under({ p: whole('p'), q: whole('q') }).contextsOf('space.md').nonFactorable, []);
  });
});

describe('token on two modifiers', () => {
  const r = new Resolver(
    doc([
      set('base', tok('color.bg', { $value: srgb(1, 1, 1) })),
      mod('scheme', { light: [{}], dark: [tok('color.bg', { $value: srgb(0, 0, 0) })] }, 'light'),
      mod('tone', { neutral: [{}], loud: [tok('color.bg', { $value: srgb(1, 0, 0) })] }, 'neutral'),
    ]),
  );
  it('chains the last modifier first and generates one token', () => {
    const c = r.contextsOf('color.bg');
    assert.deepEqual(c.chains.$value, {
      property: '$value',
      links: [
        { modifier: 'tone', path: 'color.bg', steps: { neutral: { fallThrough: 'color.bg~scheme' }, loud: { value: srgb(1, 0, 0) } } },
        {
          modifier: 'scheme',
          path: 'color.bg~scheme',
          steps: { light: { value: srgb(1, 1, 1), base: true }, dark: { value: srgb(0, 0, 0) } },
        },
      ],
      base: srgb(1, 1, 1),
      holes: [],
    });
    assert.deepEqual(c.generated, [{ path: 'color.bg~scheme', of: 'color.bg', modifier: 'scheme' }]);
    assert.deepEqual(r.dependsOn('color.bg'), { direct: ['scheme', 'tone'], through: [] });
  });
  it('valueAt follows the links, each reading its own modifier', () => {
    assert.deepEqual(r.valueAt('color.bg', { scheme: 'dark', tone: 'neutral' }), srgb(0, 0, 0));
    assert.deepEqual(r.valueAt('color.bg', { scheme: 'dark', tone: 'loud' }), srgb(1, 0, 0));
  });
  it('a generated path is accepted wherever a path is', () => {
    assert.deepEqual(r.dependsOn('color.bg~scheme'), { direct: ['scheme'], through: [] });
    const g = r.contextsOf('color.bg~scheme');
    assert.equal(g.path, 'color.bg~scheme');
    assert.equal(g.chains.$value?.links[0].path, 'color.bg~scheme');
    assert.deepEqual(r.valueAt('color.bg~scheme', { scheme: 'dark' }), srgb(0, 0, 0));
    assert.throws(() => r.contextsOf('color.bg~tone'), PathNotFoundError);
    assert.throws(() => r.contextsOf('color.nope'), PathNotFoundError);
  });
  it('valueAt needs a context for every modifier, a default or one given', () => {
    const q = new Resolver(
      doc([
        set('base', tok('color.bg', { $value: srgb(1, 1, 1) })),
        mod('scheme', { light: [{}], dark: [tok('color.bg', { $value: srgb(0, 0, 0) })] }, 'light'),
        mod('other', { a: [{}], b: [{}] }),
      ]),
    );
    assert.deepEqual(q.valueAt('color.bg', { scheme: 'dark', other: 'a' }), srgb(0, 0, 0));
    assert.throws(() => q.valueAt('color.bg', { scheme: 'dark' }), InvalidInputError);
    assert.throws(() => q.valueAt('color.bg', { nope: 'x', other: 'a' }), InvalidInputError);
    assert.throws(() => q.valueAt('color.bg', { scheme: 'nope', other: 'a' }), InvalidInputError);
    const noDefault = new Resolver(
      doc([
        set('base', tok('color.bg', { $value: srgb(1, 1, 1) })),
        mod('scheme', { light: [{}], dark: [tok('color.bg', { $value: srgb(0, 0, 0) })] }),
      ]),
    );
    assert.throws(() => noDefault.valueAt('color.bg'), InvalidInputError);
  });
});

describe('a set between two modifiers', () => {
  const r = new Resolver(
    doc([
      mod('a', { x: [tok('space.md', { $value: px(1) })], y: [tok('space.md', { $value: px(2) })] }, 'x'),
      set('mid', tok('space.md', { $value: px(3) })),
      mod('b', { x: [{}], y: [tok('space.md', { $value: px(4) })] }, 'x'),
    ]),
  );
  it('ends the walk at the set: the earlier modifier is unreachable', () => {
    const c = r.contextsOf('space.md').chains.$value!;
    assert.deepEqual(
      c.links.map((l) => l.modifier),
      ['b'],
    );
    assert.deepEqual(c.base, px(3));
    assert.deepEqual(r.dependsOn('space.md'), { direct: ['b'], through: [] });
    assert.deepEqual(r.valueAt('space.md', { a: 'y', b: 'x' }), { value: 3, unit: 'px' });
    assert.deepEqual(r.valueAt('space.md', { a: 'y', b: 'y' }), { value: 4, unit: 'px' });
  });
});

describe('a hole', () => {
  const r = new Resolver(
    doc([
      mod('scheme', { light: [tok('color.fg', { $value: srgb(0, 0, 0) })], dark: [{}] }, 'light'),
      mod('tone', { a: [{}], b: [tok('color.fg', { $value: srgb(1, 0, 0) })] }, 'a'),
    ]),
  );
  it('is reported as a combination of contexts, and not filled', () => {
    const c = r.contextsOf('color.fg').chains.$value!;
    assert.deepEqual(c.holes, [{ tone: 'a', scheme: 'dark' }]);
    assert.equal(c.base, undefined);
    assert.deepEqual(c.links[1].steps.dark, { hole: true });
  });
  it('valueAt refuses it, as the resolver has no token there', () => {
    assert.equal(r.resolve({ scheme: 'dark', tone: 'a' }).color, undefined);
    assert.throws(() => r.valueAt('color.fg', { scheme: 'dark', tone: 'a' }), PathNotFoundError);
    assert.deepEqual(r.valueAt('color.fg', { scheme: 'dark', tone: 'b' }), srgb(1, 0, 0));
  });
});

describe('an alias in one context and a literal in another', () => {
  const r = new Resolver(
    doc([
      set('base', tok('space.md', { $value: px(16) }), tok('space.lg', { $value: px(24) })),
      mod('a', { x: [{}], y: [tok('space.md', { $value: '{space.lg}' })] }, 'x'),
      mod('b', { x: [{}], y: [tok('space.lg', { $value: px(32) })] }, 'x'),
    ]),
  );
  it('is factorable and keeps the reference as a reference', () => {
    assert.deepEqual(r.contextsOf('space.md').nonFactorable, []);
    assert.deepEqual(r.contextsOf('space.md').chains.$value!.links[0].steps, {
      x: { value: px(16), base: true },
      y: { value: '{space.lg}' },
    });
  });
  it('depends on the modifiers of what it references', () => {
    assert.deepEqual(r.dependsOn('space.md'), { direct: ['a'], through: ['b'] });
    assert.deepEqual(r.dependsOn('space.lg'), { direct: ['b'], through: [] });
  });
  it('valueAt binds late: the reference sees another modifier', () => {
    assert.deepEqual(r.valueAt('space.md', { a: 'y', b: 'y' }), { value: 32, unit: 'px' });
    assert.deepEqual(r.valueAt('space.md', { a: 'y', b: 'x' }), { value: 24, unit: 'px' });
    assert.deepEqual(r.valueAt('space.md', { a: 'x', b: 'y' }), { value: 16, unit: 'px' });
  });
  it('a cycle throws as resolution does', () => {
    const c = new Resolver(doc([set('base', tok('t.a', { $value: '{t.b}' }), tok('t.b', { $value: '{t.a}' }))]));
    assert.throws(() => c.dependsOn('t.a'), CircularReferenceError);
    assert.throws(() => c.valueAt('t.a'), CircularReferenceError);
  });
});

describe('a modifier never named in resolutionOrder', () => {
  const r = new Resolver(
    doc(
      [
        set('base', tok('color.bg', { $value: srgb(1, 1, 1) })),
        mod('scheme', { light: [{}], dark: [tok('color.bg', { $value: srgb(0, 0, 0) })] }, 'light'),
      ],
      { modifiers: { extra: { default: 'p', contexts: { p: [tok('color.bg', { $value: srgb(1, 0, 0) })], q: [{}] } } } },
    ),
  );
  it('is accepted in input, depends on nothing, and does not change the value', () => {
    assert.deepEqual(r.dependsOn('color.bg'), { direct: ['scheme'], through: [] });
    assert.deepEqual(r.valueAt('color.bg', { extra: 'q' }), srgb(1, 1, 1));
    assert.deepEqual(r.valueAt('color.bg', { extra: 'p' }), srgb(1, 1, 1));
  });
});

describe('fontFamily arrays', () => {
  it('are replaced whole and factor', () => {
    const r = new Resolver(
      doc([
        set('base', tok('font.body', { $value: ['Inter', 'sans-serif'], $type: 'fontFamily' })),
        mod('script', { latin: [{}], serif: [tok('font.body', { $value: ['Georgia'] })] }, 'latin'),
      ]),
    );
    assert.deepEqual(r.contextsOf('font.body').nonFactorable, []);
    assert.deepEqual(r.contextsOf('font.body').chains.$value!.links[0].steps, {
      latin: { value: ['Inter', 'sans-serif'], base: true },
      serif: { value: ['Georgia'] },
    });
    assert.deepEqual(r.valueAt('font.body', { script: 'serif' }), ['Georgia']);
    assert.deepEqual(r.valueAt('font.body'), ['Inter', 'sans-serif']);
  });
});

describe('a name collision on a generated path', () => {
  it('is an error at the query, not a silent overwrite', () => {
    const r = new Resolver(
      doc([
        set('base', tok('color.bg', { $value: srgb(1, 1, 1) }), tok('color.bg~scheme', { $value: srgb(0, 0, 0) })),
        mod('scheme', { light: [{}], dark: [tok('color.bg', { $value: srgb(0, 0, 0) })] }, 'light'),
        mod('tone', { n: [{}], l: [tok('color.bg', { $value: srgb(1, 0, 0) })] }, 'n'),
      ]),
    );
    assert.throws(() => r.contextsOf('color.bg'), InvalidReferenceError);
  });
});

describe('a reference dependsOn cannot follow', () => {
  it('names the document, the mode and the reference it was written in', () => {
    const r = new Resolver(
      doc(
        [
          set('base', tok('space.md', { $value: px(16), $type: 'dimension' })),
          mod('density', { regular: [{}], compact: [tok('space.md', { $value: '{space.missing}' })] }, 'regular'),
        ],
        { name: 'ui' },
      ),
    );
    assert.throws(
      () => r.dependsOn('space.md'),
      (e: unknown) => {
        assert.ok(e instanceof UnresolvableReferenceError);
        assert.deepEqual(
          { reference: e.reference, tokenPath: e.tokenPath, collectionName: e.collectionName, mode: e.mode, reason: e.reason },
          { reference: '{space.missing}', tokenPath: 'space.md', collectionName: 'ui', mode: 'compact', reason: 'not-found' },
        );
        return true;
      },
    );
  });
});

describe("a chain's values in the shape lib stores", () => {
  const hex = (h: string, ...components: number[]) => ({ colorSpace: 'srgb', components, hex: h });
  const r = new Resolver(
    doc([
      set(
        'base',
        tok('color', { $type: 'color', ink: { $value: '#000000' }, bg: { $value: '#ffffff' } }),
        tok('space.md', { $type: 'dimension', $value: '16px' }),
        tok('font.body', { $type: 'fontFamily', $value: ['Inter', 'sans-serif'] }),
        tok('shadow.card', { $type: 'shadow', $value: { color: srgb(0, 0, 0), offsetX: px(0), offsetY: px(2), blur: px(4) } }),
        tok('label', { $value: '#ffffff' }),
      ),
      mod(
        'scheme',
        {
          light: [{}],
          dark: [
            tok('color.bg', { $value: '#000000' }),
            tok('space.md', { $value: '1.5rem' }),
            tok('font.body', { $value: "'Plex Sans', serif" }),
            tok('shadow.card', { $value: { color: '{color.ink}', offsetX: '0px', offsetY: '4px', blur: '8px' } }),
            tok('label', { $value: '{color.bg}' }),
          ],
          dim: [tok('color.bg', { $value: '{color.ink}' }), tok('label', { $type: 'color', $value: '#000000' })],
        },
        'light',
      ),
    ]),
  );
  const steps = (path: string) => r.contextsOf(path).chains.$value!.links[0].steps;

  it('gives a colour a context writes as a hex string the structured shape, base and base step too', () => {
    assert.deepEqual(steps('color.bg'), {
      light: { value: hex('#ffffff', 1, 1, 1), base: true },
      dark: { value: hex('#000000', 0, 0, 0) },
      dim: { value: '{color.ink}' },
    });
    assert.deepEqual(r.contextsOf('color.bg').chains.$value!.base, hex('#ffffff', 1, 1, 1));
  });
  it('gives a dimension string the {value, unit} shape', () => {
    assert.deepEqual(steps('space.md').dark, { value: px(1.5, 'rem') });
    assert.deepEqual(r.contextsOf('space.md').chains.$value!.base, px(16));
  });
  it('gives a fontFamily string with commas the array lib stores', () => {
    assert.deepEqual(steps('font.body').dark, { value: ['Plex Sans', 'serif'] });
  });
  it('keeps a composite with a member reference as written, the reference in its member', () => {
    assert.deepEqual(steps('shadow.card').dark, { value: { color: '{color.ink}', offsetX: '0px', offsetY: '4px', blur: '8px' } });
  });
  it("keeps a whole reference a string, and reads the token's own type in each context, never one reached through a reference", () => {
    assert.deepEqual(steps('label'), {
      light: { value: '#ffffff', base: true },
      dark: { value: '{color.bg}' },
      dim: { value: hex('#000000', 0, 0, 0) },
    });
    assert.equal(r.contextsOf('label').chains.$value!.base, '#ffffff');
  });
});

describe('a $type the default context changes', () => {
  // The base shows only where no link gives a value, so the type it is read as is the one it has there.
  const white = srgb(1, 1, 1);
  const base = set('base', tok('surface.fill', { $type: 'color', $value: white }));
  const theme = mod('theme', { light: [tok('surface.fill', { $type: 'dimension', $value: '8px' })], dark: [{}] }, 'light');

  it('reads the base as the type it is written with, and check() answers', () => {
    const r = new Resolver(doc([base, theme]));
    const { $value } = r.contextsOf('surface.fill').chains;
    assert.deepEqual($value!.links[0].steps, { light: { value: px(8) }, dark: { value: white, base: true } });
    assert.deepEqual($value!.base, white);
    const check = r.resolveContextsToDesignSystem().getCollection('resolved')!.check();
    assert.deepEqual([check.unresolvable, check.uncomputable, check.holes], [[], [], []]);
  });

  it('reads a step of a later link where the links in front of it give no value, for its generated path too', () => {
    const tone = mod('tone', { plain: [{}], loud: [tok('surface.fill', { $value: '#000000' })] }, 'plain');
    const r = new Resolver(doc([base, tone, theme]));
    const steps = { plain: { value: white, base: true }, loud: { value: { ...srgb(0, 0, 0), hex: '#000000' } } };
    assert.deepEqual(r.contextsOf('surface.fill').chains.$value!.links[1].steps, steps);
    const generated = r.contextsOf('surface.fill~tone').chains.$value!;
    assert.deepEqual([generated.links[0].steps, generated.base], [steps, white]);
  });

  it('gives the base the shape it has in its own context, where the type of the default would take it too', () => {
    const r = new Resolver(
      doc([
        set('base', tok('label', { $type: 'string', $value: 'Inter, serif' })),
        mod('theme', { light: [tok('label', { $type: 'fontFamily', $value: 'Menlo' })], dark: [{}] }, 'light'),
      ]),
    );
    assert.equal(r.contextsOf('label').chains.$value!.base, 'Inter, serif');
  });

  it('gives the base the shape of the default type where some context shows it as that, as 0.4.0 did', () => {
    const light = tok('label', { $type: 'fontFamily', $value: 'Menlo' });
    const print = tok('label', { $type: 'fontFamily' });
    const r = new Resolver(
      doc([
        set('base', tok('label', { $type: 'string', $value: 'Inter, serif' })),
        mod('theme', { light: [light], dark: [{}], print: [print] }, 'light'),
      ]),
    );
    const { links, base } = r.contextsOf('label').chains.$value!;
    assert.deepEqual(links[0].steps.dark, { value: 'Inter, serif', base: true });
    assert.deepEqual([links[0].steps.print, base], [{ value: ['Inter', 'serif'], base: true }, ['Inter', 'serif']]);
  });

  it('reads a value at a context of a modifier with no default, where the type beneath it refuses the value', () => {
    const size = { $type: 'dimension' };
    const r = new Resolver(
      doc([
        set('base', tok('surface.fill', { $type: 'color', $value: '8px' })),
        mod('density', { cosy: [tok('surface.fill', size)], compact: [tok('surface.fill', size)] }),
      ]),
    );
    assert.deepEqual(r.contextsOf('surface.fill').chains.$value!.base, px(8));
    assert.deepEqual(r.resolveAllToDesignSystem().getCollection('resolved')!.check().holes, []);
  });

  it('reads the base at the context of each link that shows it: the default, one with the type of the defaults, the first', () => {
    const label = (node: object) => [tok('label', node)];
    const light = label({ $type: 'fontFamily', $value: 'Menlo' });
    const baseOf = ($value: string, ...modifiers: object[]) =>
      new Resolver(doc([set('base', tok('label', { $type: 'string', $value })), ...modifiers])).contextsOf('label').chains.$value!.base;
    const size = label({ $type: 'dimension' });
    const own = label({ $value: 'own' });
    // `dark` is the only context of theme that shows the base, and gives it a type
    assert.deepEqual(baseOf('8px', mod('theme', { light, dark: size }, 'light')), px(8));
    // tone gives no value at its default, so `loud` has no say though it comes first
    const theme = mod('theme', { light, dark: [{}] }, 'light');
    assert.equal(baseOf('8px', mod('tone', { loud: size, plain: [{}], big: own }, 'plain'), theme), '8px');
    // tone does not: `kin` gives the type the defaults give, `loud` does not
    const tone = mod('tone', { big: own, loud: label({ $type: 'string' }), kin: label({ $type: 'fontFamily' }) }, 'big');
    assert.deepEqual(baseOf('Inter, serif', tone, theme), ['Inter', 'serif']);
    // a modifier with no default defines no type, unless the type beneath it refuses the value
    const density = mod('density', { cosy: size, compact: size });
    assert.equal(baseOf('8px', density, theme), '8px');
    const color = set('over', tok('label', { $type: 'color' }));
    assert.deepEqual(baseOf('8px', color, density, theme), px(8));
  });

  it('lists the holes of a generated path from its own link on', () => {
    const r = new Resolver(
      doc([
        mod('tone', { plain: [{}], loud: [tok('gap', { $type: 'dimension', $value: '4px' })] }, 'plain'),
        mod('theme', { light: [tok('gap', { $type: 'dimension', $value: '8px' })], dark: [{}] }, 'light'),
      ]),
    );
    assert.deepEqual(r.contextsOf('gap').chains.$value!.holes, [{ theme: 'dark', tone: 'plain' }]);
    assert.deepEqual(r.contextsOf('gap~tone').chains.$value!.holes, [{ tone: 'plain' }]);
  });

  it('answers for a value refused only where two contexts meet, as a build of one modifier at a time does', () => {
    // `loud` with `dark` is a color and refuses the size; no such mode is built.
    const tone = mod('tone', { plain: [{}], loud: [tok('surface.fill', { $value: '4px' })] }, 'plain');
    const r = new Resolver(doc([base, tone, theme]));
    assert.deepEqual(r.contextsOf('surface.fill').chains.$value!.links[1].steps.loud, { value: px(4) });
    assert.deepEqual(r.resolveContextsToDesignSystem().getCollection('resolved')!.check().uncomputable, []);
  });

  it('refuses a base its own type rejects', () => {
    const bad = set('base', tok('surface.fill', { $type: 'color', $value: px(8) }));
    assert.throws(() => new Resolver(doc([bad, theme])).contextsOf('surface.fill'), InvalidTokenError);
  });

  it('names the modifier and the context a refused value is written in, and none for a base', () => {
    const fill = (node: object) => [tok('surface.fill', node)];
    const refused = (where: string, ...entries: Parameters<typeof doc>[0]) => {
      const r = new Resolver(doc(entries));
      const message = `Token "resolved.surface.fill"${where}: value must be a finite number.`;
      assert.throws(() => r.contextsOf('surface.fill'), { name: 'InvalidTokenError', message });
      return r;
    };
    const size = set('base', ...fill({ $type: 'dimension', $value: px(8) }));
    const bad = { $value: { unit: 'px' } };
    const bare = set('base', ...fill({ $type: 'dimension', ...bad }));
    const tone = mod('tone', { plain: [{}], loud: fill({ $value: px(4) }) }, 'plain');
    refused(' (mode "tone=loud")', size, mod('tone', { plain: [{}], loud: fill(bad) }, 'plain'));
    refused(' (mode "tone=plain")', size, mod('tone', { plain: fill(bad), loud: [{}] }, 'plain'));
    // beneath another link, whose default covers it: no mode built one modifier at a time shows it, and check() throws
    const cover = mod('cover', { on: fill({ $value: px(2) }), off: [{}] }, 'on');
    const r = refused(' (mode "tone=loud")', size, mod('tone', { plain: [{}], loud: fill(bad) }, 'plain'), cover);
    const named = { name: 'InvalidTokenError', message: /^Token "resolved\.surface\.fill" \(mode "tone=loud"\): / };
    assert.throws(() => r.contextsOf('surface.fill~tone'), named);
    assert.throws(() => r.resolveContextsToDesignSystem().getCollection('resolved')!.check(), named);
    // a base is written in no context, whichever context shows it
    refused('', bare);
    refused('', bare, tone);
    refused('', bare, mod('tone', { plain: fill({ $type: 'dimension' }), loud: fill({ $value: px(4) }) }, 'plain'));
    // unless that context changes the type to one that refuses it
    const untyped = set('base', ...fill(bad));
    refused(' (mode "tone=plain")', untyped, mod('tone', { plain: fill({ $type: 'dimension' }), loud: fill({ $value: 1 }) }, 'plain'));
  });
});

describe('a literal brace in a document', () => {
  // The shape a data file has: a $type-less string token and a typed one.
  const r = new Resolver(
    doc([
      set(
        'base',
        tok('label', { $value: '{{no.such}}' }),
        tok('caption', { $type: 'string', $value: '{{size.sm}} is {size.sm}' }),
        tok('size.sm', { $type: 'dimension', $value: px(4) }),
      ),
    ]),
  );
  it('resolves to the literal text through resolveToDesignSystem', () => {
    const ds = r.resolveToDesignSystem();
    assert.equal(ds.resolveValue('resolved.label'), '{no.such}');
    assert.equal(ds.resolveValue('resolved.caption'), '{size.sm} is 4px');
    assert.deepEqual(ds.referencesOf('resolved.label'), []);
  });
  it('resolves to the literal text through valueAt', () => {
    assert.equal(r.valueAt('label'), '{no.such}');
    assert.equal(r.valueAt('caption'), '{size.sm} is 4px');
  });
  it('keeps the escape as written in contextsOf, and follows no reference from it', () => {
    assert.equal(r.contextsOf('label').chains.$value!.base, '{{no.such}}');
    assert.deepEqual(r.dependsOn('label'), { direct: [], through: [] });
  });
});
