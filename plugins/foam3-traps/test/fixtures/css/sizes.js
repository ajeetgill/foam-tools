// A literal for each size rule, two lines that opt out, and an opt-out whose rule name is longer than the rule's.
foam.CLASS({
  package: 'fixture',
  name: 'Sizes',
  css: `
    ^ {
      font-size: 13px;
      border-radius: 8px;
      z-index: 40;
      box-shadow: 0 2px 4px rgba(0,0,0,.2);
      padding: $gap-s 4px;
      /* lint-ok: size-round a pill */
      border-radius: 999px;
      margin: 3px;
      border-radius: 999px; /* lint-ok: size-round a pill too */
    }
    ^x {
      border-radius: 6px; /* lint-ok: size-roundx a longer name does not opt out */
    }
  `
});
