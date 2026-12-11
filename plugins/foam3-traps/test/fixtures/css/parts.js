// A copied shared part (a selector rule) and flex-only blocks (a block rule).
foam.CLASS({
  package: 'fixture',
  name: 'Parts',
  css: `
    <<card { color: $ink; }
    ^a, ^a2 { display: flex; gap: $gap-s; }
    ^b { display: flex; gap: $gap-s; color: $ink; }
    ^c { display: grid; gap: $gap-s; }
  `
});
