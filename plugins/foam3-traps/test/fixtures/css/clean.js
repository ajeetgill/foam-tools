// Tokens, maths over tokens, percents, var() and allowed words only; a css: in a comment and in a string. No findings.
// css: `padding: 3px`
foam.CLASS({
  package: 'fixture',
  name: 'Clean',
  methods: [
    function label() { var s = 'css: `padding: 3px`'; return s; }
  ],
  css: `
    ^ {
      font-size: $text-s;
      line-height: 1.4;
      border-radius: 50%;
      z-index: calc($layer-up + 1);
      padding: calc($gap-s * 2) ${this.pad}px;
      margin: 0 auto;
      gap: var(--x);
    }
  `
});
