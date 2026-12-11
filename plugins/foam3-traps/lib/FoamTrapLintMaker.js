// FoamTrapLintMaker - a pmake maker: after all models load, checks the app's classes for foam3
// traps, using the classes themselves (not text):
//   constant-clash  two axioms install the same UPPER_CASE constant
//                   (a property `width` and a message WIDTH; an enum value LABEL)
//   element-shadow  a u2 view's property, topic or action takes the name of a
//                   foam.u2.Element method (load, write, select, focus, tag, on);
//                   a method doing so is flagged unless foam3's own views
//                   override that method too (render, initE ... are hooks)
//   java-xy         a property named x or y on a class built for Java
//                   (getX() collides with ContextAware.getX())
// Run it with classLint.js. The classes checked: those whose id starts with TRAP_PREFIX when it is
// set, else every class whose file is outside the foam3 folder (TRAP_FOAM3, default foam3).
// Each finding is one tab-separated line: id, rule, detail, source file, the axiom names to find in it.

exports.description = 'checks app classes for foam3 traps: constant clashes, shadowed u2 Element methods, x/y in Java';

var path_  = require('path');
var PREFIX = process.env.TRAP_PREFIX || '';
var FOAM3  = process.env.TRAP_FOAM3 || 'foam3';

// Every model as loaded, before any is built: foam3 drops a model from UNUSED when it starts to build it and adds it
// to USED only when the build works, so a class that fails to build is in neither.
var MODELS = {};

function modelOf(id) { return foam.USED[id] || foam.UNUSED[id] || MODELS[id]; }

function sourceOf(id) {
  var m = modelOf(id);
  return m && m.source ? path_.relative(process.cwd(), m.source) : '';
}

// An app class: by its id when a prefix is set, else by where its file is.
function isApp(id) {
  if ( PREFIX ) return id.startsWith(PREFIX);
  var src = sourceOf(id);
  if ( ! src ) return ! id.startsWith('foam.');
  return ! ( src === FOAM3 || src.startsWith(FOAM3 + path_.sep) || src.startsWith('..') );
}

exports.init = function() {
  flags.loadFiles = true;
  flags.js        = true;
  flags.web       = true;
  flags.java      = true;
  // folders named test are skipped without it, and test classes hit the same traps (a test node with x and y)
  flags.test      = true;
};

// A finding names the model's file. Some foam3 versions record it on each model under node (m.source, from
// foam.sourceFile, which foam_node.js sets for the file it loads); others do not, so record it here when it is
// missing. Only foam3's last foam.CLASS (EndBoot.js, which also makes foam.USED) runs when a model is defined; an
// earlier one runs later, when the class is built, and would see another file. So wrap only once foam.USED exists,
// and again before each later POM's files in case foam.CLASS was replaced. Classes made while classes are built
// (an id class for a multi-part id) come after every file has loaded: they get no file.
var recordSource = null, loading = true;
exports.visitPOM = function() {
  if ( ! foam.USED || foam.CLASS === recordSource ) return;
  var CLASS = foam.CLASS;
  recordSource = foam.CLASS = function(m) {
    if ( loading && m && ! m.source && foam.sourceFile ) m.source = foam.sourceFile;
    return CLASS.apply(this, arguments);
  };
};

exports.end = function() {
  // Build every model (same as GrammarLintMaker / LSPMaker); a model that fails
  // to build is itself a finding.
  var findings = [];
  var out = function(line) { process.stdout.write(line + '\n'); };
  var failed = {};
  loading = false;
  MODELS = Object.assign({}, foam.UNUSED);
  for ( var i = 0 ; i < 2 ; i++ ) {
    for ( var key in foam.UNUSED ) {
      try { foam.maybeLookup(key); } catch (x) { failed[key] = x && x.message || String(x); }
    }
  }

  var ids = Object.keys(foam.USED).concat(Object.keys(failed))
    .filter(isApp)
    .filter(function(id, i, a) { return a.indexOf(id) === i; }).sort();

  var Element = foam.u2.Element;
  var elementMethods = {};
  Element.getAxiomsByClass(foam.lang.Method).forEach(function(m) { elementMethods[m.name] = true; });
  // A method name foam3's own Element subclasses override is a hook, not a trap.
  var hooks = {};
  Object.keys(foam.USED).forEach(function(id) {
    if ( isApp(id) || ! id.startsWith('foam.u2') ) return;
    var c; try { c = foam.lookup(id, true); } catch (x) { return; }
    if ( ! c || ! c.isSubClass || c === Element || ! Element.isSubClass(c) ) return;
    (c.getOwnAxiomsByClass ? c.getOwnAxiomsByClass(foam.lang.Method) : []).forEach(function(m) {
      // only overrides that do not call SUPER: those replace the method on purpose
      if ( elementMethods[m.name] && ! ( m.code && /SUPER\(/.test(m.code.toString()) ) ) hooks[m.name] = (hooks[m.name] || 0) + 1;
    });
  });

  // Element methods foam3 itself calls on an element (el.load(), el.write()):
  // a same-named method in a view replaces what the framework runs.
  var called = {};
  try {
    var src = require('fs').readFileSync(path_.join(process.cwd(), FOAM3, 'src/foam/u2/Element2.js'), 'utf8');
    var re = /\b(?:this|self|el|n|c|newE|child|e|parent)\.([a-zA-Z_]+)\(/g, m;
    while ( ( m = re.exec(src) ) ) if ( elementMethods[m[1]] ) called[m[1]] = true;
  } catch (x) { out('[class-lint] cannot read Element2.js: ' + x.message); }

  ids.forEach(function(id) {
    if ( failed[id] && ! foam.USED[id] ) {
      findings.push(clashFromFailure(id, failed[id]) || [id, 'build-failed', failed[id], []]);
      return;
    }
    var cls; try { cls = foam.lookup(id, true); } catch (x) { findings.push([id, 'build-failed', x.message, []]); return; }
    if ( ! cls || ! cls.getOwnAxioms ) return;
    var model = foam.USED[id];
    checkConstants(cls, model, findings);
    if ( cls.isSubClass && Element.isSubClass(cls) ) checkShadow(cls, elementMethods, hooks, called, findings);
    checkJavaXY(cls, model, findings);
  });

  findings.forEach(function(f) { out([ '[class-lint-row]', f[0], f[1], f[2], sourceOf(f[0]), f[3].join(',') ].join('\t')); });
  out('[class-lint] ' + ids.length + ' classes checked');
  process.exitCode = findings.length ? 1 : 0;
};

// A constant listed before the property it clashes with makes foam3's installConstant throw while the class builds
// ('Class constant conflict: <id>.<CONST> from: <name> and ...'), so the class never exists to be checked: name the
// clash from the raw model instead of reporting a failed build.
function clashFromFailure(id, message) {
  var m = /^Class constant conflict: \S+\.([A-Z0-9_]+) from: /.exec(String(message));
  var model = m && modelOf(id);
  if ( ! model ) return null;
  var names = [];
  [ [ 'properties', 'property' ], [ 'actions', 'action' ], [ 'constants', 'constant' ], [ 'messages', 'message' ] ].forEach(function(k) {
    ( Array.isArray(model[k[0]]) ? model[k[0]] : [] ).forEach(function(a) {
      var n = a && ( a.name || ( typeof a === 'string' ? a : null ) );
      if ( n && foam.String.constantize(n) === m[1] ) names.push(k[1] + ' ' + n);
    });
  });
  if ( names.length < 2 ) return null;
  var find = names.map(function(n) { return n.split(' ').pop(); }).sort(function(a, b) { return ( b === m[1] ) - ( a === m[1] ); });
  return [id, 'constant-clash', m[1] + ' <- ' + names.join(', '), find];
}

// Axioms that install a class constant, by constant name.
function checkConstants(cls, model, findings) {
  var byConst = {};
  var ownNames = {}; cls.getOwnAxioms().forEach(function(a) { if ( a.name ) ownNames[a.name] = true; });
  if ( model ) ['properties','actions','constants'].forEach(function(k) { ( Array.isArray(model[k]) ? model[k] : [] ).forEach(function(a) { var n = a && ( a.name || ( typeof a === 'string' ? a : null ) ); if ( n ) ownNames[n] = true; }); });
  var add = function(name, kind) {
    if ( ! name ) return;
    var k = foam.String.constantize(name);
    ( byConst[k] = byConst[k] || {} )[kind + ' ' + name] = true;
  };
  cls.getAxiomsByClass(foam.lang.Property).forEach(function(a) { add(a.name, 'property'); });
  cls.getAxiomsByClass(foam.lang.Action).forEach(function(a) { add(a.name, 'action'); });
  if ( foam.i18n && foam.i18n.MessageAxiom ) cls.getAxiomsByClass(foam.i18n.MessageAxiom).forEach(function(a) { add(a.name, 'message'); });
  if ( foam.lang.Constant ) cls.getAxiomsByClass(foam.lang.Constant).forEach(function(a) { add(a.name, 'constant'); });
  // A property named `values` makes VALUES a Property, not an enum's list.
  if ( Array.isArray(cls.VALUES) ) cls.VALUES.forEach(function(v) { add(v.name, 'enum value'); });
  // Raw model too: a message the class dropped on a clash is still in the model.
  if ( model ) {
    ( Array.isArray(model.messages) ? model.messages : [] ).forEach(function(m) { add(m.name || m, 'message'); });
    ( Array.isArray(model.values)   ? model.values   : [] ).forEach(function(v) { add(v.name || v, 'enum value'); });
  }
  Object.keys(byConst).forEach(function(k) {
    var names = Object.keys(byConst[k]);
    // An axiom named in UPPER_CASE (a constant/message/enum value) next to a
    // differently spelled one (a property) is the clash; same spelling = override.
    var spellings = {}; names.forEach(function(n) { spellings[n.split(' ').pop()] = true; });
    if ( Object.keys(spellings).length < 2 ) return;
    // installConstant throws when two of these meet; a message is a plain
    // getter, so a message over an inherited property only hides its constant.
    var hard = names.filter(function(n) { return ! /^message /.test(n); });
    var hardSpell = {}; hard.forEach(function(n) { hardSpell[n.split(' ').pop()] = true; });
    var own = names.some(function(n) { var nm = n.split(' ').pop(); return ! /^message /.test(n) && ownNames[nm]; });
    // A message over an inherited property only hides the constant: no build fails, so it is not reported.
    if ( ! ( Object.keys(hardSpell).length > 1 || own ) ) return;
    // the names to find in the file: the upper-case one (a constant, message or enum value) first
    var find = names.map(function(n) { return n.split(' ').pop(); }).sort(function(a, b) { return ( b === k ) - ( a === k ); });
    findings.push([cls.id, 'constant-clash', k + ' <- ' + names.join(', '), find]);
  });
}

function checkShadow(cls, elementMethods, hooks, called, findings) {
  cls.getOwnAxioms().forEach(function(a) {
    if ( ! a.name || ! elementMethods[a.name] ) return;
    var kind = a.cls_ && a.cls_.name;
    if ( foam.lang.Method.isInstance(a) ) {
      // An override that calls SUPER, or of a hook foam3's own views override, is intended.
      if ( hooks[a.name] >= 3 || ! called[a.name] ) return;
      if ( a.code && /SUPER\(/.test(a.code.toString()) ) return;
      findings.push([cls.id, 'element-shadow', 'method ' + a.name + '() replaces foam.u2.Element.' + a.name + '(), which foam3 calls on every element', [a.name]]);
    } else if ( foam.lang.Property.isInstance(a) || foam.lang.Action.isInstance(a) || kind === 'Topic' ) {
      findings.push([cls.id, 'element-shadow', kind + ' ' + a.name + ' hides foam.u2.Element.' + a.name + '()', [a.name]]);
    }
  });
}

function checkJavaXY(cls, model, findings) {
  var fl = model && model.flags;
  if ( fl && ( Array.isArray(fl) ? fl.indexOf('java') === -1 : ! /java/.test(String(fl)) ) ) return;
  cls.getOwnAxiomsByClass(foam.lang.Property).forEach(function(p) {
    if ( p.name === 'x' || p.name === 'y' ) findings.push([cls.id, 'java-xy', 'property ' + p.name + ' makes get' + p.name.toUpperCase() + '() in Java', [p.name]]);
  });
}
