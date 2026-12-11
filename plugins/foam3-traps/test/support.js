// Shared by the foam3-traps tests: agent-checks' throwaway repo, a config that turns the foam3 pack on, and the
// foam3 checkout some tests need.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const base = require('../../agent-checks/test/support.js');

const PLUGIN = path.join(__dirname, '..');
const CONFIG = "module.exports = { packs: [ 'agent-checks/generic', 'foam3-traps/foam3' ] };\n";

// A foam3 checkout (FOAM3_DIR) for the tests that load foam3 itself: the class lint and the CSS audit.
// Without it they are skipped and say why.
const FOAM3 = process.env.FOAM3_DIR && fs.existsSync(path.join(process.env.FOAM3_DIR, 'tools', 'pmake.js')) ? path.resolve(process.env.FOAM3_DIR) : null;
const NEEDS_FOAM3 = FOAM3 ? false : 'set FOAM3_DIR to a foam3 checkout to run this test';

// The foam3 pack loads only in a repo with a foam3 folder: these repos get an empty one.
const FOAM3_MARK = { 'foam3/src/.keep': '' };

/** check.js over the whole of one commit, with the foam3 pack on (or the config given). */
const checkAll = (t, files, config = CONFIG) => base.checkAll(t, { ...FOAM3_MARK, ...files }, config);
/** check.js over the second of two commits, with the foam3 pack on (or the config given). */
const checkChange = (t, before, after, config = CONFIG) => base.checkChange(t, { ...FOAM3_MARK, ...before }, after, config);

module.exports = { ...base, PLUGIN, CONFIG, FOAM3, FOAM3_MARK, NEEDS_FOAM3, checkAll, checkChange };
